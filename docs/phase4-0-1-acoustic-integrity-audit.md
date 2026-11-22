# SILENTRA — Phase 4.0.1: Acoustic Engine Integrity Audit Report

**Date**: 2026-11-22  
**Auditor**: Senior Acoustic Systems Engineer & Full-Stack Architect  
**Prior Commit Audited**: `38a5e5d` (`feat(acoustic): implement Phase 4.0 acoustic intelligence engine and data model`)  
**Status**: Audit Completed, Corrected, and Verified  
**Branch**: `main`

---

## 1. Executive Summary & Audit Scope

Prior to approving the visual heatmap rendering layer (Phase 4.1), this targeted audit evaluated the mathematical integrity, state stability, and data provenance of the Phase 4.0 acoustic engine.

The audit verified five critical architectural dimensions:
1. **Alert Hysteresis & State Stability**: Elimination of rapid threshold chattering/flapping via dual-threshold hysteresis (trigger vs. recovery) and sustained recovery durations.
2. **Wall Attenuation Qualification**: Formal classification of all wall barrier transmission coefficients as `PROVISIONAL_ASSUMPTION` to prevent false claims of calibrated laboratory acoustics.
3. **Microphone Calibration & Provenance**: Enforcement that raw uncalibrated INMP441 ADC amplitude cannot claim verified $\text{dB SPL}$ status, and strict separation between physical `measuredDb` and model-derived `estimatedDb`.
4. **ESP32 DevKit V1 Pin Configuration**: Technical audit of documented GPIO assignments (GPIO 18, 19, 21), identifying an unverified default I2C/I2S bus conflict risk.
5. **Spatial Geometry & CAD Consistency**: Verification that ray-wall intersection, point-in-polygon containment, and zone mapping operate deterministically on `FLOOR_1_CAD_DATA`.

All 28 unit tests across 4 suites passed with 100% success. Full TypeScript verification (`tsc -b`) and Vite production bundling succeeded with zero errors.

---

## 2. Issues Discovered & Corrections Implemented

| Area | Issue Discovered in Phase 4.0 | Severity | Technical Correction Implemented in Phase 4.0.1 |
| :--- | :--- | :---: | :--- |
| **Alert Engine** | Single-threshold evaluation caused immediate resolution when noise dropped below trigger ($54.9\,\text{dB}$ vs $55.0\,\text{dB}$), leading to rapid alert chattering/flapping and alert ID recreation upon fluctuations. | **High** | Implemented **Dual-Threshold Hysteresis State Machine** with separate recovery thresholds ($3.0\,\text{dB}$ deadband for Warning, $2.0\,\text{dB}$ for Critical) and configurable sustained recovery duration ($2,000\,\text{ms}$). |
| **Alert Lifecycle** | Fluctuations near threshold generated duplicate alert IDs for the same continuous acoustic event. | **Medium** | Enforced **Canonical Alert ID Preservation**: Alert ID is anchored to the event start timestamp and remains immutable across deadband fluctuations, escalations, and de-escalations. |
| **Barrier Attenuation** | Wall transmission loss coefficients ($10\,\text{dB}$ Glass, $16\,\text{dB}$ Partition, etc.) lacked explicit source attribution, risking the false impression of certified acoustic lab tests. | **Medium** | Added `AttenuationSourceClassification` and explicitly marked all default coefficients as `PROVISIONAL_ASSUMPTION` with technical disclaimers. |
| **Acoustic Provenance** | `AcousticReading` lacked a programmatic guard preventing uncalibrated sensors or models from asserting verified $\text{dB SPL}$ status. | **High** | Added `isVerifiedSpl: boolean` and implemented `validateReadingProvenance()`. Uncalibrated hardware readings or synthetic estimates claiming verified SPL are rejected. |
| **ESP32 Hardware Pinout** | GPIO 18/19/21 documented for INMP441 I2S, but GPIO 21 is the ESP32 hardware default for I2C SDA, creating a potential bus conflict with the SSD1306 display if `Wire.begin()` defaults are used. | **High** | Marked hardware pinout as `UNVERIFIED — PENDING BENCH TEST & FIRMWARE COMMISSIONING`. Documented required `Wire.begin(22, 23)` remapping and oscilloscope verification protocol. |

---

## 3. Mathematical & Architectural Specification

### 3.1 Dual-Threshold Hysteresis State Machine

To eliminate alert chattering, every architectural zone configures dual threshold boundaries and dual timing requirements:

$$\Delta L_{\text{deadband, warn}} = L_{\text{warn, trigger}} - L_{\text{warn, recovery}} \ge 3.0\,\text{dB}$$
$$\Delta L_{\text{deadband, crit}} = L_{\text{crit, trigger}} - L_{\text{crit, recovery}} \ge 2.0\,\text{dB}$$

```mermaid
stateDiagram-v2
    [*] --> NORMAL
    
    NORMAL --> WARNING: L >= Warn Trigger for >= Exceedance Duration (3s)
    NORMAL --> CRITICAL: L >= Crit Trigger for >= Exceedance Duration (3s)
    
    WARNING --> CRITICAL: L >= Crit Trigger for >= Exceedance Duration (3s)
    CRITICAL --> WARNING: L <= Crit Recovery for >= Recovery Duration (2s)
    
    WARNING --> WARNING: Warn Recovery < L < Warn Trigger (Hysteresis Deadband)
    CRITICAL --> CRITICAL: Crit Recovery < L < Crit Trigger (Hysteresis Deadband)
    
    WARNING --> NORMAL: L <= Warn Recovery for >= Recovery Duration (2s)
    CRITICAL --> NORMAL: L <= Warn Recovery for >= Recovery Duration (2s)
```

#### State Transition Matrix:
| Current State | Observed Level ($L$) Condition | Timer Condition | Next State | Action / Lifecycle |
| :--- | :--- | :--- | :--- | :--- |
| **NORMAL** | $L \ge L_{\text{crit, trig}}$ ($60\,\text{dB}$) | $t_{\text{exceed}} \ge t_{\text{req\_exceed}}$ ($3\text{s}$) | **CRITICAL** | Instantiate new `AcousticAlert` (`alertLevel: 'CRITICAL'`). |
| **NORMAL** | $L \ge L_{\text{warn, trig}}$ ($55\,\text{dB}$) | $t_{\text{exceed}} \ge t_{\text{req\_exceed}}$ ($3\text{s}$) | **WARNING** | Instantiate new `AcousticAlert` (`alertLevel: 'WARNING'`). |
| **NORMAL** | $L < L_{\text{warn, trig}}$ | Any | **NORMAL** | Timers reset to 0. No alert. |
| **WARNING** | $L \ge L_{\text{crit, trig}}$ ($60\,\text{dB}$) | $t_{\text{exceed}} \ge t_{\text{req\_exceed}}$ ($3\text{s}$) | **CRITICAL** | Escalate alert; update `thresholdDb`; **preserve canonical alertId**. |
| **WARNING** | $L_{\text{warn, rec}} < L < L_{\text{crit, trig}}$ ($52.0 < L < 60.0$) | Any | **WARNING** | **Deadband Active**: maintain alert, update `observedDb`, no chattering. |
| **WARNING** | $L \le L_{\text{warn, rec}}$ ($L \le 52.0\,\text{dB}$) | $t_{\text{rec}} < t_{\text{req\_rec}}$ ($2\text{s}$) | **WARNING** | Recovery timer accumulating; alert remains active. |
| **WARNING** | $L \le L_{\text{warn, rec}}$ ($L \le 52.0\,\text{dB}$) | $t_{\text{rec}} \ge t_{\text{req\_rec}}$ ($2\text{s}$) | **NORMAL** | **Full Recovery**: mark active alert `RESOLVED`, archive to history. |
| **CRITICAL** | $L_{\text{crit, rec}} < L$ ($L > 58.0\,\text{dB}$) | Any | **CRITICAL** | Maintain `CRITICAL`; update `observedDb`. |
| **CRITICAL** | $L_{\text{warn, rec}} < L \le L_{\text{crit, rec}}$ ($52.0 < L \le 58.0$) | $t_{\text{rec}} \ge t_{\text{req\_rec}}$ ($2\text{s}$) | **WARNING** | De-escalate to `WARNING`; **preserve canonical alertId**. |
| **CRITICAL** | $L \le L_{\text{warn, rec}}$ ($L \le 52.0\,\text{dB}$) | $t_{\text{rec}} \ge t_{\text{req\_rec}}$ ($2\text{s}$) | **NORMAL** | **Full Recovery**: mark alert `RESOLVED`, archive to history. |

### 3.2 Zone Threshold Registry with Hysteresis

Configured in [`frontend/src/features/noise-monitoring/data/acousticZoneConfig.ts`](file:///c:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/frontend/src/features/noise-monitoring/data/acousticZoneConfig.ts):

| Zone Code | Zone Description | Warning Trigger | Warning Recovery | Critical Trigger | Critical Recovery | Exceedance Duration | Recovery Duration |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **ZN-01A** | Quiet Study Carrels | $55.0\,\text{dB}$ | $52.0\,\text{dB}$ | $60.0\,\text{dB}$ | $58.0\,\text{dB}$ | $3,000\,\text{ms}$ | $2,000\,\text{ms}$ |
| **ZN-01B** | Central Stacks & Reference | $62.0\,\text{dB}$ | $59.0\,\text{dB}$ | $67.0\,\text{dB}$ | $65.0\,\text{dB}$ | $5,000\,\text{ms}$ | $3,000\,\text{ms}$ |
| **ZN-01C** | Collaborative Study Pods | $68.0\,\text{dB}$ | $65.0\,\text{dB}$ | $73.0\,\text{dB}$ | $71.0\,\text{dB}$ | $8,000\,\text{ms}$ | $4,000\,\text{ms}$ |

---

## 4. Wall Attenuation Qualification

All wall transmission loss coefficients in SILENTRA are classified as:
$$\text{classification: } \mathbf{PROVISIONAL\_ASSUMPTION}$$

```typescript
export const DEFAULT_WALL_ATTENUATION_CONFIG: WallAttenuationConfiguration = {
  defaultAttenuationDb: 15.0,
  maxCumulativeAttenuationDb: 50.0,
  byWallType: {
    GLASS: 10.0,
    PARTITION: 16.0,
    EXTERIOR: 35.0,
    INTERIOR: 18.0,
  },
  classification: {
    GLASS: 'PROVISIONAL_ASSUMPTION',
    PARTITION: 'PROVISIONAL_ASSUMPTION',
    EXTERIOR: 'PROVISIONAL_ASSUMPTION',
    INTERIOR: 'PROVISIONAL_ASSUMPTION',
  },
  qualificationNotes: 'PROVISIONAL MODELING ASSUMPTIONS: Coefficients represent uncalibrated engineering estimates based on typical architectural literature values (ASTM E90/ISO 10140 reference archetypes adjusted for open library flanking paths). They have NOT been experimentally verified through in-situ acoustic impulse or sound transmission suite measurements.',
};
```

### Cumulative Attenuation Cap ($50.0\,\text{dB}$)
In real facilities, acoustic flanking paths (diffraction over suspended acoustic tile grids, airflow ducts, and door undercuts) limit the maximum direct acoustic attenuation between separate spaces to approximately $45$ to $55\,\text{dB}$. Even if a ray intersects two structural concrete exterior walls ($35 + 35 = 70\,\text{dB}$), cumulative transmission loss is bounded at $50.0\,\text{dB}$ to avoid predicting an unphysical absolute acoustic vacuum.

---

## 5. Microphone Calibration & Provenance Rules

Implemented in [`frontend/src/features/noise-monitoring/engine/provenanceValidator.ts`](file:///c:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/frontend/src/features/noise-monitoring/engine/provenanceValidator.ts):

1. **Uncalibrated Microphone Status**:  
   The physical INMP441 MEMS microphone outputs raw 24-bit PCM digital samples over I2S. Without physical bench calibration against an acoustic reference source ($94.0\,\text{dB SPL}$ at $1\,\text{kHz}$), the sensor cannot establish true sound pressure level. It is strictly tagged:
   ```json
   {
     "dataOrigin": "HARDWARE",
     "calibrationStatus": "UNCALIBRATED",
     "isVerifiedSpl": false
   }
   ```
2. **Rejection of Uncalibrated Claims**:  
   Any `AcousticReading` that asserts `isVerifiedSpl: true` while `calibrationStatus === 'UNCALIBRATED'` fails `validateReadingProvenance()` and is rejected.
3. **Mutual Exclusivity Guard**:  
   A reading must contain either `measuredDb` or `estimatedDb`, never both. Hardware telemetry sets `estimatedDb = null`; spatial propagation estimates set `measuredDb = null`.
4. **Model Output Provenance**:  
   Every reading computed by `estimateZoneAcousticReading()` or `computeSpatialAcousticGrid()` is stamped with `dataOrigin: 'ESTIMATED'`, `calibrationStatus: 'DERIVED'`, and `isVerifiedSpl: false`.
5. **No Distributed Sensor Fabrications**:  
   The library floor plan features exactly **one** physical hardware microphone node. The engine strictly forbids synthesizing multiple physical sensor devices.

---

## 6. ESP32 DevKit V1 Hardware Pinout Audit

### 6.1 Pin Assignment Matrix
| Component | Function | Documented Pin | Firmware Verification Status | Hardware Bus Conflict Risk Assessment |
| :--- | :--- | :---: | :---: | :--- |
| **INMP441** | I2S SCK (Bit Clock) | `GPIO 18` | `UNVERIFIED` | Shares VSPI SCK line. Acceptable if SPI bus is unused. |
| **INMP441** | I2S WS (Word Select) | `GPIO 19` | `UNVERIFIED` | Shares VSPI MISO line. Acceptable if SPI bus is unused. |
| **INMP441** | I2S SD (Serial Data) | `GPIO 21` | **CRITICAL RISK** | **CONFLICT WITH DEFAULT I2C SDA**: On ESP32 Arduino framework, `Wire.begin()` defaults to `SDA = GPIO 21` and `SCL = GPIO 22`. If default Wire is called, GPIO 21 conflicts directly with I2S Serial Data, corrupting microphone DMA packets or locking the I2C bus! |
| **SSD1306** | I2C SDA (Display Data) | `GPIO 22` | `UNVERIFIED` | Requires non-default I2C initialization: `Wire.begin(22, 23)`. |
| **SSD1306** | I2C SCL (Display Clock) | `GPIO 23` | `UNVERIFIED` | Requires non-default I2C initialization: `Wire.begin(22, 23)`. |
| **Piezo Buzzer** | PWM Alarm Actuator | `GPIO 4` | `UNVERIFIED` | Standard GPIO output / LEDC PWM channel. |
| **KW11-3Z Chair 1**| Microswitch Input | `GPIO 14` | `UNVERIFIED` | Standard digital input with internal pullup. |
| **KW11-3Z Chair 2**| Microswitch Input | `GPIO 27` | `UNVERIFIED` | Standard digital input with internal pullup. |
| **IR Beam A** | Gate Transit Receiver | `GPIO 25` | `UNVERIFIED` | Standard digital input with internal pullup. |
| **IR Beam B** | Gate Transit Receiver | `GPIO 26` | `UNVERIFIED` | Standard digital input with internal pullup. |

### 6.2 Required Hardware Commissioning Protocol
Before physical ESP32 firmware deployment:
1. **Explicit I2C Remapping**: Firmware code MUST initialize the I2C bus with explicit pin arguments:
   ```cpp
   Wire.begin(22, 23); // Explicit SDA=GPIO22, SCL=GPIO23 (prevents GPIO 21 default collision)
   ```
2. **I2S Driver Initialization**: Initialize I2S peripheral with DMA buffer on `I2S_NUM_0`:
   ```cpp
   i2s_pin_config_t pin_config = {
     .bck_io_num = 18,
     .ws_io_num = 19,
     .data_out_num = I2S_PIN_NO_CHANGE,
     .data_in_num = 21
   };
   ```
3. **Oscilloscope Waveform Check**: Validate with an oscilloscope or 8-channel logic analyzer that BCLK (GPIO 18), WS (GPIO 19), and SD (GPIO 21) have sharp digital edges without capacitive bus loading from display signals.

---

## 7. Automated Test Execution Results

All 28 unit tests across 4 test suites passed with 100% compliance:

```text
▶ Acoustic Alert Evaluation Engine with Hysteresis
  ✔ 1. Warning and Critical threshold crossings after required exceedance duration (2.30ms)
  ✔ 2. Hysteresis Deadband: fluctuations around warning threshold (53.0 to 55.5 dB) maintain alert without chattering (0.34ms)
  ✔ 3. Hysteresis Deadband: fluctuations around critical threshold (58.5 to 60.5 dB) maintain Critical state without flapping (0.20ms)
  ✔ 4. Full recovery below warning recovery threshold (<= 52 dB) resolves ONLY after required recovery duration (0.28ms)
  ✔ 5. De-escalation from Critical to Warning below critical recovery threshold (<= 58 dB) after recovery duration (0.26ms)
  ✔ 6. Acknowledged alert status is preserved until fully recovered (0.24ms)
  ✔ 7. Data origin preservation: HARDWARE, DEMO, and ESTIMATED alerts retain provenance (0.18ms)
✔ Acoustic Alert Evaluation Engine with Hysteresis (4.90ms)

▶ Acoustic Mathematics & Stability Engine
  ✔ 1. Free-field distance attenuation obeys Inverse-Square Law: L2 = L1 - 20*log10(r2/r1) (0.72ms)
  ✔ 2. Doubling distance produces ~6.02 dB attenuation (0.20ms)
  ✔ 3. Logarithmic source combination (Energetic Log-Sum-Exp) (0.30ms)
  ✔ 4. Wall attenuation (Transmission Loss subtraction) (0.15ms)
  ✔ 5. Minimum distance handling (Near-field clamp prevents singularity) (0.19ms)
  ✔ 6. Invalid input handling & boundary validation (1.62ms)
  ✔ 12. Numerical stability across extreme dynamic ranges (0.24ms)
✔ Acoustic Mathematics & Stability Engine (4.50ms)

▶ Spatial Acoustic Propagation & Geometry Engine
  ✔ 4. Line-segment intersection correctly identifies intersecting and non-intersecting rays (0.90ms)
  ✔ 4. Ray-wall attenuation across architectural CAD walls (0.26ms)
  ✔ 4b. Multiple wall intersections and cumulative attenuation cap (maxCumulativeAttenuationDb) (0.19ms)
  ✔ 4c. Wall attenuation coefficients are qualified as PROVISIONAL_ASSUMPTION (0.08ms)
  ✔ 5. Single source spatial estimation accounts for distance decay and barriers (0.44ms)
  ✔ 11. Data origin integrity: Hardware vs Demo vs Estimated values strictly partitioned (1.26ms)
  ✔ 12. Spatial sampling and zone containment (Jordan curve point-in-polygon) (2.67ms)
✔ Spatial Acoustic Propagation & Geometry Engine (7.38ms)

▶ Acoustic Provenance & Calibration Integrity
  ✔ 1. Uncalibrated hardware sensor CANNOT claim verified dB SPL status (2.22ms)
  ✔ 2. Uncalibrated hardware reading with isVerifiedSpl: false is VALID (0.21ms)
  ✔ 3. Field-calibrated hardware reading with full metadata is VALID (0.19ms)
  ✔ 4. Field-calibrated claim WITHOUT metadata is REJECTED (0.19ms)
  ✔ 5. Model-estimated reading CANNOT claim verified dB SPL or set measuredDb (0.19ms)
  ✔ 6. Mutual exclusivity: reading with both measuredDb and estimatedDb is REJECTED (0.15ms)
  ✔ 7. Out-of-range decibel values are REJECTED (0.16ms)
✔ Acoustic Provenance & Calibration Integrity (4.74ms)

============================================================
TOTAL TEST RESULTS: 28 PASSED | 0 FAILED | DURATION: 371.8ms
============================================================
```

### Build & Regression Status:
- `tsc -b`: Passed (zero TypeScript compiler warnings or errors).
- `vite build`: Production bundle generated in $5.09\,\text{s}$.
- `test_phase3_0_1_validation.py`: Passed (11/11 criteria satisfied).

---

## 8. Remaining Limitations & Phase 4.1 Readiness

1. **Acoustic Wave Physics**: The engine models direct-ray geometric distance attenuation, wall transmission losses, and energetic source summation. It does not calculate 3D wave diffraction around partition corners, edge scattering, or room reverberation decay ($RT_{60}$).
2. **Frequency Weighting**: Sound levels represent broadband A-weighted Sound Pressure Level ($\text{dBA}$) without individual octave band filtering.
3. **Physical Telemetry Standby**: The engine is fully ready to receive live telemetry from the ESP32 via MQTT in Phase 5. In the interim, simulated demonstration sources provide realistic acoustic baselines for visual heatmap verification.

The acoustic calculation engine is **fully qualified, stable, hysteresis-verified, and approved for Phase 4.1 heatmap visualization**.
