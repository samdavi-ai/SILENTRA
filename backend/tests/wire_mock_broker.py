"""
SILENTRA — Loopback Asyncio MQTT 3.1.1 Wire Protocol Mock Broker

Enables deterministic, real TCP socket-level protocol validation for:
- Connection handshakes and credential verification (CONNACK return codes)
- Topic subscriptions (SUBSCRIBE / SUBACK)
- QoS 1 PUBLISH delivery over real TCP sockets
- Real-time observation of client PUBACK packets over the network
- Simulated broker disconnections, reconnections, and redeliveries
"""
import asyncio
import struct
import time
from typing import Dict, List, Optional, Tuple


def _encode_varlen(length: int) -> bytes:
    """Encodes an integer into MQTT variable-length remaining length bytes."""
    encoded = bytearray()
    while True:
        byte = length % 128
        length //= 128
        if length > 0:
            byte |= 0x80
        encoded.append(byte)
        if length == 0:
            break
    return bytes(encoded)


async def _read_varlen(reader: asyncio.StreamReader) -> int:
    """Decodes MQTT variable-length remaining length from a stream."""
    multiplier = 1
    value = 0
    while True:
        byte_data = await reader.readexactly(1)
        byte = byte_data[0]
        value += (byte & 127) * multiplier
        if (byte & 128) == 0:
            break
        multiplier *= 128
        if multiplier > 128 * 128 * 128:
            raise ValueError("Malformed variable length integer")
    return value


class WireMockBroker:
    """
    In-process, asynchronous MQTT 3.1.1 broker running over real local TCP sockets.
    """

    def __init__(self, host: str = "127.0.0.1", port: int = 0):
        self.host = host
        self.port = port
        self.server: Optional[asyncio.Server] = None
        self.actual_port: int = 0

        # Authentication credentials store: {username: password}
        self.valid_credentials: Dict[str, str] = {
            "srv_telemetry_ingestion": "silentra_test_password",
            "dev_esp32_dev_test_01": "slt_valid_test_token_42",
        }
        self.require_auth: bool = True

        # Observability and capture state
        self.connected_clients: List[str] = []
        self.subscribed_topics: List[Tuple[str, int]] = []
        self.received_pubacks: List[Tuple[int, float]] = []  # (packet_id, timestamp)
        self.published_messages: List[Tuple[str, bytes, int, int]] = []  # (topic, payload, qos, mid)

        self._active_writer: Optional[asyncio.StreamWriter] = None
        self._next_packet_id: int = 1
        self._puback_event = asyncio.Event()

    async def start(self):
        """Starts the local TCP server on ephemeral port."""
        self.server = await asyncio.start_server(self._handle_client, self.host, self.port)
        self.actual_port = self.server.sockets[0].getsockname()[1]

    async def stop(self):
        """Stops the TCP server and closes all active client sockets."""
        if self._active_writer and not self._active_writer.is_closing():
            self._active_writer.close()
            try:
                await self._active_writer.wait_closed()
            except Exception:
                pass

        if self.server:
            self.server.close()
            await self.server.wait_closed()

    async def _handle_client(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter):
        self._active_writer = writer

        try:
            while not reader.at_eof():
                # Read 1 byte fixed header packet type
                header_byte = await reader.read(1)
                if not header_byte:
                    break

                packet_type = header_byte[0] >> 4
                flags = header_byte[0] & 0x0F
                remaining_len = await _read_varlen(reader)
                packet_data = await reader.readexactly(remaining_len)

                if packet_type == 1:  # CONNECT
                    connack_rc = self._process_connect(packet_data)
                    # CONNACK packet: 0x20, remaining length 2, session present (0), return code
                    writer.write(bytes([0x20, 0x02, 0x00, connack_rc]))
                    await writer.drain()
                    if connack_rc != 0:
                        writer.close()
                        break

                elif packet_type == 8:  # SUBSCRIBE
                    packet_id = (packet_data[0] << 8) | packet_data[1]
                    # Parse subscribed topic
                    t_len = (packet_data[2] << 8) | packet_data[3]
                    topic = packet_data[4:4 + t_len].decode("utf-8")
                    req_qos = packet_data[4 + t_len]
                    self.subscribed_topics.append((topic, req_qos))
                    # SUBACK packet: 0x90, remaining length 3, packet_id (2 bytes), granted QoS
                    writer.write(bytes([0x90, 0x03, packet_id >> 8, packet_id & 0xFF, req_qos]))
                    await writer.drain()

                elif packet_type == 4:  # PUBACK
                    packet_id = (packet_data[0] << 8) | packet_data[1]
                    self.received_pubacks.append((packet_id, time.perf_counter()))
                    self._puback_event.set()

                elif packet_type == 12:  # PINGREQ
                    # PINGRESP: 0xD0, 0x00
                    writer.write(bytes([0xD0, 0x00]))
                    await writer.drain()

                elif packet_type == 14:  # DISCONNECT
                    break

        except (asyncio.IncompleteReadError, ConnectionResetError):
            pass
        finally:
            if not writer.is_closing():
                writer.close()

    def _process_connect(self, data: bytes) -> int:
        """Parses CONNECT variable header & payload, returns CONNACK return code (0 = success)."""
        # Protocol name length
        proto_len = (data[0] << 8) | data[1]
        proto_name = data[2:2 + proto_len].decode("ascii", errors="ignore")
        proto_level = data[2 + proto_len]
        flags = data[3 + proto_len]
        # Keepalive is next 2 bytes
        offset = 6 + proto_len

        # Client ID
        cid_len = (data[offset] << 8) | data[offset + 1]
        client_id = data[offset + 2:offset + 2 + cid_len].decode("utf-8", errors="ignore")
        self.connected_clients.append(client_id)
        offset += 2 + cid_len

        has_username = bool(flags & 0x80)
        has_password = bool(flags & 0x40)

        username = ""
        password = ""

        if has_username:
            u_len = (data[offset] << 8) | data[offset + 1]
            username = data[offset + 2:offset + 2 + u_len].decode("utf-8", errors="ignore")
            offset += 2 + u_len

        if has_password:
            p_len = (data[offset] << 8) | data[offset + 1]
            password = data[offset + 2:offset + 2 + p_len].decode("utf-8", errors="ignore")
            offset += 2 + p_len

        if self.require_auth:
            if not has_username:
                return 4  # Bad user name or password
            expected_pw = self.valid_credentials.get(username)
            if expected_pw is None or expected_pw != password:
                return 5  # Not authorized

        return 0  # Connection Accepted

    async def inject_publish(
        self,
        topic: str,
        payload: bytes,
        qos: int = 1,
        retain: bool = False,
    ) -> int:
        """
        Sends a PUBLISH packet to the connected client over the real TCP socket.
        Returns the packet identifier (mid).
        """
        if not self._active_writer or self._active_writer.is_closing():
            raise ConnectionError("No active client connection on mock broker")

        mid = self._next_packet_id
        self._next_packet_id = (self._next_packet_id % 65535) + 1

        topic_bytes = topic.encode("utf-8")
        variable_header = bytearray()
        variable_header.extend(struct.pack("!H", len(topic_bytes)))
        variable_header.extend(topic_bytes)

        if qos > 0:
            variable_header.extend(struct.pack("!H", mid))

        packet_body = bytes(variable_header) + payload
        fixed_header_byte = (0x30) | (qos << 1) | (1 if retain else 0)
        packet = bytes([fixed_header_byte]) + _encode_varlen(len(packet_body)) + packet_body

        self._active_writer.write(packet)
        await self._active_writer.drain()
        self.published_messages.append((topic, payload, qos, mid))
        return mid

    async def wait_for_puback(self, expected_mid: int, timeout: float = 2.0) -> bool:
        """Waits for a PUBACK packet corresponding to expected_mid over the wire."""
        start = time.perf_counter()
        while time.perf_counter() - start < timeout:
            for mid, _ in self.received_pubacks:
                if mid == expected_mid:
                    return True
            self._puback_event.clear()
            try:
                remaining = timeout - (time.perf_counter() - start)
                if remaining > 0:
                    await asyncio.wait_for(self._puback_event.wait(), timeout=remaining)
            except asyncio.TimeoutError:
                break
        return False
