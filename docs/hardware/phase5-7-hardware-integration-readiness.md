# SILENTRA — Phase 5.7: Hardware Integration & Physical Commissioning Readiness

## 1. Purpose & Hardware Boundary Definition

This document formalizes the engineering handoff specifications, electrical prerequisites, pin assignments, calibration procedures, and safety checklists required before physical sensor hardware is commissioned.

> [!IMPORTANT]
> **Strict Prototype Status Invariant**:
> Prototype device `ESP32-DEV-PROTOTYPE-01` remains strictly **`OFFLINE`** and **`UNCOMMISSIONED`**.
> No live physical hardware telemetry was claimed, emitted, or recorded in the Phase 5.7 software release.
> Physical hardware commissioning is a dedicated post-release operational phase.

---

## 2. Hardware Architecture & Component Bill of Materials (BOM)

```
+-------------------------------------------------------------------+
|                     ESP32-WROOM-32 Microcontroller                |
|                                                                   |
| [3.3V / 5V DC]      [Wi-Fi 802.11 b/g/n]      [MQTT Client QoS 1] |
+--------+---------------------+---------------------+--------------+
         |                     |                     |
         v                     v                     v
   [Microswitch]        [Dual Breakbeam]        [I2S MEMS Mic]
  Seat Occupancy       Gate Entry / Exit       Acoustic Sensor
    (GPIO 14)          (GPIO 16 / 17)             (I2S_PORT0)
```

| Component | Hardware Model | Interface | GPIO Pin Mapping | Functional Purpose |
| :--- | :--- | :--- | :--- | :--- |
| **MCU Board** | ESP32-WROOM-32 (38-pin DevKit) | Micro-USB / 5V DC | - | Central IoT edge telemetry node. |
| **Seat Sensor** | Mechanical Microswitch (NO/NC) | Digital GPIO | `GPIO 14` (Internal Pull-Up) | Desk occupancy switch closure. |
| **Gate Sensor A** | Infrared Breakbeam (5mm) | Digital GPIO | `GPIO 16` (Internal Pull-Up) | Outer gate entry detection beam. |
| **Gate Sensor B** | Infrared Breakbeam (5mm) | Digital GPIO | `GPIO 17` (Internal Pull-Up) | Inner gate entry detection beam. |
| **Acoustic Sensor** | INMP441 / ICS-43434 MEMS Mic | Digital I2S Bus | `BCLK: GPIO 26`<br>`WS/LRC: GPIO 25`<br>`SD/DIN: GPIO 33` | Omnidirectional 24-bit acoustic sampling. |
| **Status Display** | 16x2 Character LCD + PCF8574 | I2C Bus | `SDA: GPIO 21`<br>`SCL: GPIO 22` | Local desk status & SPL indicator. |

---

## 3. Critical Pin Collision Resolution (I2C vs I2S)

> [!CAUTION]
> **Pin Conflict Warning**: Standard ESP32 I2C pins use `GPIO 21` (SDA) and `GPIO 22` (SCL). Early firmware sketches mapped I2S DIN to `GPIO 22`.
> **Mandatory Production Assignment**:
> - I2C LCD: `SDA = GPIO 21`, `SCL = GPIO 22`.
> - I2S Microphone: `DIN = GPIO 33` (Input-only / ADC1 pin, completely isolating I2S audio from I2C bus traffic).

---

## 4. Physical Wiring & Electrical Safety Checklist

Before powering the prototype board:
- [ ] **Power Supply**: Dedicated 5V DC regulated power adapter rated at minimum 2.0A.
- [ ] **Decoupling Capacitors**: $100\mu\text{F}$ electrolytic capacitor placed across 5V and GND rail; $0.1\mu\text{F}$ ceramic capacitor placed across 3.3V and GND near MEMS sensor.
- [ ] **Logic Level Matching**: Verify PCF8574 I2C backpack is powered at 5V with level-shifting pull-ups or confirmed 3.3V tolerant.
- [ ] **Microswitch Debounce**: External $10\text{k}\Omega$ pull-up resistor with $100\text{nF}$ hardware RC low-pass filter to debounce mechanical switch chatter.
- [ ] **Polarity Check**: Inspect all VCC and GND terminals with digital multimeter prior to initial power-on.

---

## 5. Firmware Build & Provisioning Workflow

### 5.1 Build Environment
- **Framework**: ESP-IDF v5.1+ or PlatformIO (Arduino-ESP32 v2.0.14+).
- **Flash Configuration**: QIO, 40MHz, 4MB Flash (Partition table: `default.csv` with minimum 1.5MB app space).

### 5.2 Device Commissioning Sequence
1. **Generate Cryptographic Token on Backend**:
   ```bash
   python -m app.scripts.provision_device --device-id "ESP32-DEV-PROTOTYPE-01" \
     --seats "FL01-ZNA-S001" --zones "ZN-01A" --gates "FL01-GATE-MAIN"
   ```
2. **Flash Credentials to NVS Partition**:
   Write Wi-Fi SSID, Wi-Fi Password, Device Token, and Broker MQTTS CA cert into ESP32 non-volatile storage (`NVS`).
3. **Verify Mosquitto ACL Synchronization**:
   Ensure `deploy/mosquitto/config/mosquitto.acl` grants publish rights to:
   - `silentra/dev/main-lib/device/ESP32-DEV-PROTOTYPE-01/heartbeat`
   - `silentra/dev/main-lib/seat/FL01-ZNA-S001/occupancy`
   - `silentra/dev/main-lib/zone/ZN-01A/noise`
   - `silentra/dev/main-lib/gate/FL01-GATE-MAIN/passage`

---

## 6. Acoustic Calibration Acceptance Criteria

> [!WARNING]
> Uncalibrated sensor telemetry is strictly quarantined by the ingestion pipeline (`is_verified_spl = false`).
> To achieve verified SPL status:

1. **Acoustic Reference Calibrator**: Place sensor in a Class 1 Sound Level Calibrator emitting $94.0\text{ dB SPL}$ pure sine wave at $1000\text{ Hz}$.
2. **Sampling Verification**: Record raw 24-bit RMS digital sample amplitude over a 1000ms window ($N=16000$ samples @ $16\text{ kHz}$).
3. **Sensitivity Offset Calculation**:
   $$\text{Offset} = 94.0 - 20\log_{10}(\text{RMS}_{\text{cal}})$$
4. **Firmware Hardening**: Store calibrated offset in NVS and set `is_device_calibrated = true` in telemetry payloads.
5. **Backend Acceptance**: Verify incoming noise samples produce `status = ACCEPTED` and are labeled `HARDWARE` in `noise_readings` and `alerts`.
