# SILENTRA — Phase 4.0: Acoustic Intelligence Engine & Data Model Report

**Date**: 2026-11-22  
**Status**: Completed & Verified  
**Branch**: `main`  
**Phase**: Phase 4.0 — Acoustic Intelligence Engine & Data Model  
**Scope**: Mathematical Propagation Model, Acoustic Type System, CAD-Integrated Ray-Wall Attenuation, Alert Evaluation Engine, Spatial Sampling Grid, and Automated Unit Testing.

---

## 1. Executive Summary

Phase 4.0 establishes the foundational spatial acoustic calculation engine for SILENTRA. It provides a deterministic, mathematically sound acoustic propagation model and alerting pipeline that operates directly on the validated 2D architectural CAD floor geometry (`FLOOR_1_CAD_DATA`).

The acoustic engine intentionally separates mathematical calculation from visual rendering:
- **Phase 4.0 Scope**: Acoustic types, propagation equations, barrier attenuation, source registries, continuous alert duration evaluation, and unit test suites.
- **Strict Boundary**: Zero 2D canvas heatmap rendering, zero 3D Three.js heatmap shaders, zero MQTT telemetry integration, and zero changes to backend or firmware scaffolding.

All 19 test cases across 3 dedicated test suites passed with 100% success, and the full Vite/TypeScript production build completed with zero errors.

---

## 2. Mathematical Foundation & Propagation Equations

### 2.1 Free-Field Distance Decay (Inverse-Square Law)

For an idealized point acoustic source radiating in spherical or hemispherical free space, sound pressure level decreases logarithmically with distance:

$$L_2 = L_1 - 20 \log_{10}\left(\frac{r_2}{r_1}\right)$$

Where:
- $L_1$ is the reference Sound Pressure Level (SPL) in $\text{dB}$ measured at reference distance $r_1$ (standard: $1.0\,\text{m}$).
- $L_2$ is the estimated Sound Pressure Level at receiver distance $r_2$ (in meters).
- $r_1$ is the reference distance ($1.0\,\text{m}$).
- $r_2$ is the Euclidean distance from source $(x_s, y_s)$ to receiver $(x_r, y_r)$.

**Doubling Distance Property**:  
Every doubling of distance ($r_2 = 2 \cdot r_1$) results in an attenuation of:
$$20 \log_{10}(2) \approx 6.0206\,\text{dB}$$

### 2.2 Near-Field Boundary Clamp & Singularity Protection

As $r_2 \to 0$, standard logarithmic decay tends toward $+\infty$. To model physical near-field acoustic characteristics and prevent numeric singularities or division by zero, the effective distance is clamped:

$$r_{\text{eff}} = \max(r_2, r_{\min})$$

Where $r_{\min} = 0.5\,\text{m}$. Any receiver positioned within $0.5\,\text{m}$ of a sound emitter is evaluated at the $0.5\,\text{m}$ boundary level ($L_1 + 6.02\,\text{dB}$ above the $1\,\text{m}$ reference).

### 2.3 Wall Transmission Loss & Architectural Barrier Attenuation

When sound propagates from a source to a receiver across library walls, each intersected wall segment imparts transmission loss (Sound Reduction Index $R_w$):

$$L_{\text{incident}} = \max\left(L_{\text{free}} - \sum_{i=1}^{k} \Delta L_{\text{wall}, i}, \, L_{\text{ambient}}\right)$$

Intersections are determined using exact 2D line segment intersection tests between the direct ray $(x_s, y_s) \to (x_r, y_r)$ and every architectural wall segment in `FLOOR_1_CAD_DATA.walls`.

#### Attenuation Coefficients by Wall Type:
| Wall Type | Material Description | Transmission Loss ($\Delta L_{\text{wall}}$) |
| :--- | :--- | :--- |
| **GLASS** | Architectural acoustic laminated glass (Collaborative Pods) | $10.0\,\text{dB}$ |
| **PARTITION** | Internal drywall / acoustic baffle partition ($0.15\,\text{m}$) | $16.0\,\text{dB}$ |
| **INTERIOR** | Solid masonry interior dividing wall ($0.15\,\text{m}$) | $18.0\,\text{dB}$ |
| **EXTERIOR** | Structural concrete building envelope ($0.30\,\text{m}$) | $35.0\,\text{dB}$ |

**Acoustic Flanking Path Limit**:  
In real buildings, sound diffracts over suspended ceiling tiles, through shared HVAC ducting, and through door gaps. Therefore, cumulative direct-path barrier attenuation is capped at $50.0\,\text{dB}$ (`maxCumulativeAttenuationDb: 50.0`). Sound levels are never permitted to drop below the zone's configured ambient noise floor.

### 2.4 Energetic Logarithmic Source Combination (Log-Sum-Exp)

Decibel levels represent logarithmic ratios of sound power and **cannot be added linearly** ($50\,\text{dB} + 50\,\text{dB} \neq 100\,\text{dB}$). Uncorrelated acoustic sources add energetically based on their root-mean-square acoustic pressures:

$$L_{\text{total}} = 10 \log_{10}\left( \sum_{i=1}^{N} 10^{L_i / 10} \right)$$

#### Numerical Stability via Log-Sum-Exp:
To prevent IEEE-754 floating-point underflow or overflow when aggregating extreme dynamic ranges, the engine applies the normalized Log-Sum-Exp formulation:

$$M = \max(L_1, L_2, \dots, L_N)$$
$$L_{\text{total}} = M + 10 \log_{10}\left( \sum_{i=1}^{N} 10^{(L_i - M) / 10} \right)$$

This guarantees strict numeric precision whether combining whisper levels ($20\,\text{dB}$) or loud alarms ($130\,\text{dB}$).

---

## 3. Acoustic Data Model

The data model is implemented in [`frontend/src/types/acoustic.ts`](file:///c:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/frontend/src/types/acoustic.ts) and exported globally.

```typescript
export type CalibrationStatus = 
  | 'UNCALIBRATED' 
  | 'FACTORY' 
  | 'FIELD_CALIBRATED' 
  | 'SYNTHETIC' 
  | 'DERIVED';

export type AcousticSourceStatus = 
  | 'ACTIVE' 
  | 'STANDBY' 
  | 'FAULT' 
  | 'OFFLINE';

export type AcousticDataOrigin = 
  | 'HARDWARE' 
  | 'DEMO' 
  | 'ESTIMATED';

export type AlertLevel = 
  | 'WARNING' 
  | 'CRITICAL';

export type AlertAcknowledgementStatus = 
  | 'UNACKNOWLEDGED' 
  | 'ACKNOWLEDGED' 
  | 'RESOLVED';
```

### 3.1 Strict Separation of Measured vs. Estimated Values

A strict invariant is enforced across the entire data model:
- `measuredDb: number | null`
- `estimatedDb: number | null`

| Entity Type | `dataOrigin` | `calibrationStatus` | `measuredDb` | `estimatedDb` |
| :--- | :--- | :--- | :--- | :--- |
| **Physical ESP32 INMP441** | `HARDWARE` | `UNCALIBRATED` | `number` (e.g. 52.4) | `null` |
| **Simulated Noise Source** | `DEMO` | `SYNTHETIC` | `number` (e.g. 69.5) | `null` |
| **Spatial Model Point** | `ESTIMATED` | `DERIVED` | `null` | `number` (e.g. 54.1) |
| **Zone Aggregated Level** | `ESTIMATED` | `DERIVED` | `null` | `number` (e.g. 51.8) |

Under no circumstances can an estimated propagation value overwrite physical hardware telemetry.

---

## 4. Architectural Zone Configuration & Thresholds

Project thresholds are configured in [`frontend/src/features/noise-monitoring/data/acousticZoneConfig.ts`](file:///c:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/frontend/src/features/noise-monitoring/data/acousticZoneConfig.ts):

| Zone Code | Zone Name | Warning Threshold | Critical Threshold | Required Exceedance Duration | Ambient Floor |
| :--- | :--- | :---: | :---: | :---: | :---: |
| **ZN-01A** | Quiet Study Carrels | $55.0\,\text{dB}$ | $60.0\,\text{dB}$ | $3,000\,\text{ms}$ ($3.0\,\text{s}$) | $32.0\,\text{dB}$ |
| **ZN-01B** | Central Stacks & Desks | $62.0\,\text{dB}$ | $67.0\,\text{dB}$ | $5,000\,\text{ms}$ ($5.0\,\text{s}$) | $38.0\,\text{dB}$ |
| **ZN-01C** | Collaborative Study Pods | $68.0\,\text{dB}$ | $73.0\,\text{dB}$ | $8,000\,\text{ms}$ ($8.0\,\text{s}$) | $42.0\,\text{dB}$ |

> [!NOTE]
> These are initial configurable SILENTRA project policy values, not universal acoustic standards. They can be calibrated or reconfigured per facility in the future Settings module.

---

## 5. Alert Evaluation Engine

Implemented in [`frontend/src/features/noise-monitoring/engine/acousticAlertEngine.ts`](file:///c:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/frontend/src/features/noise-monitoring/engine/acousticAlertEngine.ts).

### 5.1 Deterministic Evaluation Workflow

```mermaid
flowchart TD
    Reading["Incoming AcousticReading"] --> Extract["Extract Observed SPL (dB)"]
    Extract --> CheckThresh{"Observed dB vs Zone Thresholds"}
    
    CheckThresh -- "< Warning Limit" --> NormalState["State = NORMAL<br/>Reset Exceedance Timer to 0"]
    NormalState --> WasActive{"Active Alert Present?"}
    WasActive -- Yes --> Resolve["Resolve Alert<br/>Set Status = RESOLVED<br/>Archive to History"]
    WasActive -- No --> ReturnNull["Return null"]
    
    CheckThresh -- ">= Warning Limit" --> Exceed["Exceedance Detected<br/>Start/Accumulate Timer: delta t"]
    Exceed --> CheckDur{"exceedanceDuration >= requiredDuration?"}
    CheckDur -- No --> Suppress["Transient Noise Filtered<br/>Return null (No False Alarm)"]
    CheckDur -- Yes --> AlertActive{"Active Alert for this Event?"}
    AlertActive -- Yes --> UpdateExisting["Update Existing Alert<br/>Update observedDb & durationMs<br/>Preserve Canonical alertId<br/>Check Escalation (WARN -> CRIT)"]
    AlertActive -- No --> CreateNew["Generate New AcousticAlert<br/>Status = UNACKNOWLEDGED<br/>alertId = alert-zone-timestamp"]
```

### 5.2 Key Alerting Rules
1. **False Alarm Suppression**: Isolated or transient acoustic impulses (e.g. dropped pen, door slam lasting $< 3\,\text{s}$) do not trigger alerts. The sustained violation condition must be satisfied.
2. **Immediate Reset on Recovery**: When readings fall below the warning threshold, the continuous duration accumulator immediately resets to zero. If an alert was active, it transitions to `RESOLVED` with an ISO timestamp.
3. **Duplicate Prevention**: Ongoing violations update the existing `AcousticAlert` instance (updating `observedDb`, `durationMs`, and escalations) while preserving the original `alertId`.
4. **Lifecycle Tracking**: Fully supports `UNACKNOWLEDGED` $\to$ `ACKNOWLEDGED` $\to$ `RESOLVED`.
5. **Data Origin Provenance**: The alert retains the provenance (`HARDWARE`, `DEMO`, `ESTIMATED`) of the generating reading.

---

## 6. Testing & Validation Results

Unit tests were executed using `tsx --test` against deterministic inputs covering all 12 required test conditions.

### 6.1 Test Summary Table
| # | Test Suite | Test Scenario | Expected Outcome | Status |
| :-: | :--- | :--- | :--- | :-: |
| **1** | `acousticMath.test.ts` | Free-field distance attenuation ($L_2 = L_1 - 20\log_{10}(r_2/r_1)$) | $80\,\text{dB}$ at $1\text{m} \to 60\,\text{dB}$ at $10\text{m} \to 40\,\text{dB}$ at $100\text{m}$ | **PASS** |
| **2** | `acousticMath.test.ts` | Doubling distance behavior | Exact $6.02\,\text{dB}$ attenuation per doubling ($1\text{m}\to 2\text{m}$, $2\text{m}\to 4\text{m}$, $5\text{m}\to 10\text{m}$) | **PASS** |
| **3** | `acousticMath.test.ts` | Logarithmic source combination | $60\,\text{dB} + 60\,\text{dB} = 63.01\,\text{dB}$; $4 \times 50\,\text{dB} = 56.02\,\text{dB}$; $70\,\text{dB} + 45\,\text{dB} = 70.01\,\text{dB}$ | **PASS** |
| **4** | `acousticMath.test.ts` | Wall attenuation & floor clamp | $70\,\text{dB} - 16\,\text{dB} = 54\,\text{dB}$; large loss clamped to ambient floor | **PASS** |
| **5** | `acousticMath.test.ts` | Minimum distance near-field clamp | $r = 0.0\text{m}$ and $0.2\text{m}$ clamp to $0.5\text{m}$ ($86.02\,\text{dB}$); no singularity | **PASS** |
| **6** | `acousticMath.test.ts` | Invalid input handling | Throws `TypeError` on NaN, Infinity, negative distance; validates $[0, 140]\,\text{dB}$ | **PASS** |
| **7** | `acousticAlertEngine.test.ts` | Zone threshold evaluation | Normal ($50\,\text{dB}$), Warning ($56.5\,\text{dB}$), Critical ($65\,\text{dB}$) thresholds evaluated | **PASS** |
| **8** | `acousticAlertEngine.test.ts` | Continuous exceedance duration | 0ms, 1500ms, 2999ms produce no alert; 3000ms triggers alert | **PASS** |
| **9** | `acousticAlertEngine.test.ts` | Alert reset behavior | Level drop to normal resets timer and transitions active alert to `RESOLVED` | **PASS** |
| **10** | `acousticAlertEngine.test.ts` | Duplicate alert prevention | Ongoing violation updates existing alert without creating duplicate IDs | **PASS** |
| **11** | `propagationModel.test.ts` | Hardware/Demo isolation | `SRC-HW-MIC-01` strictly `HARDWARE`/`UNCALIBRATED`; estimated reading `measuredDb === null` | **PASS** |
| **12** | `acousticMath.test.ts` | Numerical stability | Log-Sum-Exp computes $130\,\text{dB} + 130\,\text{dB} = 133.01\,\text{dB}$ without overflow | **PASS** |
| **13** | `propagationModel.test.ts` | Ray-wall segment intersection | Correctly detects crossing vs parallel vs skew rays | **PASS** |
| **14** | `propagationModel.test.ts` | CAD wall transmission loss | Ray across $Y=13.5$ partition incurs $\ge 16.0\,\text{dB}$ transmission loss | **PASS** |
| **15** | `propagationModel.test.ts` | Spatial sampling & containment | Jordan curve algorithm correctly classifies Zone 1A vs Zone 1C coordinates | **PASS** |
| **16** | `propagationModel.test.ts` | Spatial grid generation | Generates regular metric sampling points across $36\text{m} \times 24\text{m}$ floor | **PASS** |
| **17** | `acousticAlertEngine.test.ts` | Acknowledgement workflow | Transitions `UNACKNOWLEDGED` $\to$ `ACKNOWLEDGED` $\to$ `RESOLVED` | **PASS** |
| **18** | `acousticAlertEngine.test.ts` | Flicker spike rejection | Noise spiking for 2s, dipping for 1s, spiking for 1.5s does not trigger 3s alert | **PASS** |
| **19** | `acousticAlertEngine.test.ts` | Alert origin preservation | Hardware reading produces hardware alert; estimated produces estimated alert | **PASS** |

**Execution Result**: 19 passed, 0 failed, 3 suites passed in $266.6\,\text{ms}$.

---

## 7. Build & Regression Verification

- **TypeScript Compilation**: `tsc -b` passed with zero errors (`strict: true`, `noUncheckedIndexedAccess: true`, `noUnusedLocals: true`).
- **Production Bundle**: `vite build` generated production distribution in $17.45\,\text{s}$.
- **Phase 3.0.1 Regression Suite**: `test_phase3_0_1_validation.py` executed:
  - 24 chairs verified.
  - 31 furniture items aligned.
  - 3 architectural zones verified.
  - Hardware seats `FL01-ZNA-S001` and `FL01-ZNA-S002` locked in `UNKNOWN / DISCONNECTED`.
  - Manual simulation controls locked for hardware seats.
  - 2D/3D synchronization intact.
  - **All 11 regression criteria passed**.

---

## 8. Known Limitations & Future Integration Requirements

### 8.1 Model Limitations
1. **Geometric Approximation**: The engine implements direct-ray distance decay with barrier transmission loss and a flanking cap. It does NOT compute complex wave diffraction around corners, phase interference, or room reverberation time ($RT_{60}$).
2. **Frequency Weighting**: Calculations currently assume broadband A-weighted Sound Pressure Level ($\text{dBA}$). Octave band decomposition ($63\,\text{Hz}$ to $8\,\text{kHz}$) is not modeled.

### 8.2 Future Physical Microphone Integration (Phase 5)
1. **Single Prototype Microphone**: The physical prototype features **one** INMP441 I2S microphone connected to the ESP32 DevKit V1 (GPIO 18, 19, 21), positioned in Zone ZN-01A. It must never be simulated as a distributed sensor grid.
2. **Acoustic Calibration**: Prior to deployment as a verified SPL monitor, the INMP441 ADC raw output must be calibrated against a Class 1 or Class 2 reference acoustic calibrator ($94.0\,\text{dB}$ SPL at $1\,\text{kHz}$) to determine the hardware sensitivity offset ($S_{\text{offset}}$) and noise floor. Until calibrated, its status remains `UNCALIBRATED`.
3. **Data Pipeline**: The physical ESP32 will transmit rolling $L_{\text{Aeq}}$ telemetry via MQTT, which will feed into this engine's `evaluateReading()` pipeline.

---

## 9. Modified and Created Files Inventory

### Created Engine & Configuration Files:
- [`frontend/src/types/acoustic.ts`](file:///c:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/frontend/src/types/acoustic.ts) — Core domain types and interfaces.
- [`frontend/src/features/noise-monitoring/engine/acousticMath.ts`](file:///c:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/frontend/src/features/noise-monitoring/engine/acousticMath.ts) — Mathematical decay, Log-Sum-Exp, barrier, and stability functions.
- [`frontend/src/features/noise-monitoring/engine/propagationModel.ts`](file:///c:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/frontend/src/features/noise-monitoring/engine/propagationModel.ts) — Ray-wall intersection, single & multi-source spatial estimation, and zone aggregation.
- [`frontend/src/features/noise-monitoring/engine/acousticSampling.ts`](file:///c:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/frontend/src/features/noise-monitoring/engine/acousticSampling.ts) — Jordan curve polygon containment, centroid calculation, and floor sampling grid generation.
- [`frontend/src/features/noise-monitoring/engine/acousticAlertEngine.ts`](file:///c:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/frontend/src/features/noise-monitoring/engine/acousticAlertEngine.ts) — Continuous exceedance duration tracker, deduplication, and alert lifecycle manager.
- [`frontend/src/features/noise-monitoring/data/acousticZoneConfig.ts`](file:///c:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/frontend/src/features/noise-monitoring/data/acousticZoneConfig.ts) — Zone thresholds, duration requirements, and wall transmission loss coefficients.
- [`frontend/src/features/noise-monitoring/data/demoAcousticSources.ts`](file:///c:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/frontend/src/features/noise-monitoring/data/demoAcousticSources.ts) — Standby uncalibrated hardware microphone and synthetic demonstration noise sources.

### Created Unit Test Files:
- [`frontend/src/features/noise-monitoring/tests/acousticMath.test.ts`](file:///c:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/frontend/src/features/noise-monitoring/tests/acousticMath.test.ts) — 7 mathematical tests.
- [`frontend/src/features/noise-monitoring/tests/propagationModel.test.ts`](file:///c:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/frontend/src/features/noise-monitoring/tests/propagationModel.test.ts) — 5 spatial propagation tests.
- [`frontend/src/features/noise-monitoring/tests/acousticAlertEngine.test.ts`](file:///c:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/frontend/src/features/noise-monitoring/tests/acousticAlertEngine.test.ts) — 7 alert evaluation and duration tests.

### Modified Files:
- [`frontend/src/types/index.ts`](file:///c:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/frontend/src/types/index.ts) — Re-exported acoustic type definitions.
- [`frontend/package.json`](file:///c:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/frontend/package.json) — Added `test` script (`tsx --test`) and `tsx` dependency.
- [`docs/phase4-0-acoustic-engine-report.md`](file:///c:/Users/Beenit/OneDrive/Desktop/LIBRARY_SEATING/docs/phase4-0-acoustic-engine-report.md) — Comprehensive technical report.
