/**
 * SILENTRA — Acoustic Sources Registry
 * 
 * STRICT HARDWARE VS DEMO SEPARATION:
 * - Single physical INMP441 microphone tied to ESP32 DevKit V1 prototype in Zone ZN-01A.
 * - Physical sensor is explicitly UNCALIBRATED and in STANDBY until physical handshake.
 * - Never fabricate a multi-microphone physical network when only 1 physical microphone exists.
 * - DEMO sources are explicitly tagged with dataOrigin: 'DEMO' and calibrationStatus: 'SYNTHETIC'.
 */

import { AcousticSource } from '../../../types/acoustic.ts';

export const INITIAL_ACOUSTIC_SOURCES: AcousticSource[] = [
  // ==============================================================================
  // 1. PHYSICAL HARDWARE PROTOTYPE SENSOR (ESP32 DevKit V1 + INMP441)
  // ==============================================================================
  {
    sourceId: 'src-hw-mic-01',
    floorId: 'floor-1',
    zoneId: 'zone-1a',
    x: 4.95, // Mounted at Quiet Study Carrel Desk 02 workbench
    y: 18.0,
    measurementLevelDb: 52.4, // Standby reference baseline
    measurementTimestamp: '2026-11-22T09:00:00.000Z',
    dataOrigin: 'HARDWARE',
    calibrationStatus: 'UNCALIBRATED',
    sourceStatus: 'STANDBY',
    referenceDistanceMeters: 1.0,
    isVerifiedSpl: false, // Uncalibrated physical sensor cannot claim verified dB SPL
    pinoutVerificationStatus: 'UNVERIFIED', // Documented as GPIO 18/19/21; bench test & I2C/I2S conflict check pending
    label: 'ESP32 INMP441 Hardware Microphone #1 (Pinout UNVERIFIED)',
    description: 'Physical I2S MEMS microphone module attached to ESP32 DevKit V1 prototype. Documented wiring: SCK=GPIO18, WS=GPIO19, SD=GPIO21. PIN CONFIGURATION STATUS: UNVERIFIED (Pending physical bench test & I2C/I2S bus conflict validation; standard ESP32 Wire.begin() defaults SDA to GPIO 21 which conflicts with I2S SD unless custom Wire.begin(22, 23) is explicitly initialized in firmware). Monitored in Zone ZN-01A (Uncalibrated Standby).',
  },

  // ==============================================================================
  // 2. DEMONSTRATION SIMULATED NOISE SOURCES (EXPLICITLY FLAGGED DEMO)
  // ==============================================================================
  {
    sourceId: 'src-demo-collab-01',
    floorId: 'floor-1',
    zoneId: 'zone-1c',
    x: 25.0, // Collaborative Pod A center conference table
    y: 17.5,
    measurementLevelDb: 69.5, // Active team discussion
    measurementTimestamp: '2026-11-22T09:00:00.000Z',
    dataOrigin: 'DEMO',
    calibrationStatus: 'SYNTHETIC',
    sourceStatus: 'ACTIVE',
    referenceDistanceMeters: 1.0,
    label: 'Simulated Collaborative Discussion Pod A',
    description: 'Simulated conversational group study noise in Zone ZN-01C.',
  },
  {
    sourceId: 'src-demo-stacks-01',
    floorId: 'floor-1',
    zoneId: 'zone-1b',
    x: 18.0, // Central Stacks Range 02 aisle
    y: 7.5,
    measurementLevelDb: 58.0, // Intermittent book handling and steps
    measurementTimestamp: '2026-11-22T09:00:00.000Z',
    dataOrigin: 'DEMO',
    calibrationStatus: 'SYNTHETIC',
    sourceStatus: 'ACTIVE',
    referenceDistanceMeters: 1.0,
    label: 'Simulated Central Stacks Activity',
    description: 'Simulated browsing foot traffic and book handling in Zone ZN-01B.',
  },
];
