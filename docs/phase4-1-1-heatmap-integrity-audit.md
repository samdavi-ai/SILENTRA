# SILENTRA — Phase 4.1.1: 2D Heatmap Provenance & Interaction Audit

## Executive Summary

This targeted audit investigated and resolved five critical areas in SILENTRA's interactive 2D acoustic heatmap system:
1. **Critical Physical Microphone Input Isolation**: Uncalibrated physical sensor telemetry was traced from its configuration origin through to spatial rendering. All uncalibrated hardware sources have been strictly excluded from acoustic propagation and stripped of false decibel annotations.
2. **Out-of-Bounds Pointer Coordinate Mapping**: When cursor coordinates breach any of the four floor edges or corners ($X < 0, X > 36.0, Y < 0, Y > 24.0$), the spatial sample is instantly cleared, extrapolated dB calculations are suppressed, and an explicit `Outside Floor Boundary` status is displayed.
3. **Seat Tooltip Acoustic Provenance**: All 24 seats now display explicit, mandatory provenance tags (`ESTIMATED`, `DEMO (SYNTH)`, or `Standby (Uncalibrated HW)`). The prior 44.1 dB artifact was traced, resolved, and documented.
4. **Heatmap Spatial Interpolation & Boundary Limits**: Validated behavior across zone borders, wall barriers, coverage voids, and zero-source conditions.
5. **Regression Verification**: 37/37 unit tests passing, 11/11 Phase 3 regression criteria passing, and 0 TypeScript build errors.

---

## Visual Audit Evidence

Images saved to `docs/images/`:
- `phase4_1_1_estimated_calibrated_isolation.png`: ESTIMATED field showing physical microphone isolated with `ESP32 MIC · RAW (UNCAL)` badge, no false dB suffix, no radiating waves, and quiet carrels at ambient baseline.
- `phase4_1_1_seat_hover_provenance.png`: Seat hover tooltip showing `35.1 dB · ESTIMATED` on `FL01-ZNA-S001` with explicit provenance in tooltip and bottom HUD.
- `phase4_1_1_outside_floor_hover.png`: Outside-floor hover at (-3.0, 15.0) showing `Outside Floor Boundary` state with cleared spatial sample (no dB, no volume icon).
- `phase4_1_1_hardware_standby.png`: HARDWARE standby state showing disclosure banner and suppression of fabricated raster.
- `phase4_1_1_demo_synthetic_sources.png`: DEMO synthetic field with explicit `DEMO SRC 70dB` and `DEMO SRC 58dB` markers.

---

## 1. Critical Physical Microphone Input Audit

### 1.1 Complete Trace of the Phase 4.1 "ESP32 MIC 52 dB" & "44.1 dB" Reading

#### Exact Pipeline Trace:
1. **Source Configuration (`demoAcousticSources.ts`)**:
   `src-hw-mic-01` was registered with `measurementLevelDb: 52.4` (a raw standby figure), `calibrationStatus: 'UNCALIBRATED'`, `isVerifiedSpl: false`, and `pinoutVerificationStatus: 'UNVERIFIED'`.
2. **Filtering in Heatmap Generator (`heatmapGenerator.ts`)**:
   When `dataOrigin === 'ESTIMATED'`, the filter returned `true` for all sources, passing `src-hw-mic-01` into the propagation model as if it were an acoustic sound emitter.
3. **Propagation Calculation (`propagationModel.ts`)**:
   `estimateTotalSoundLevelAtPoint` allowed sources with `sourceStatus === 'STANDBY'` and did not check `calibrationStatus` or `isVerifiedSpl`.
4. **Seat 1 Decibel Value**:
   Seat `FL01-ZNA-S001` (at $X=3.0\text{m}, Y=20.0\text{m}$) is located $2.79\text{m}$ from `src-hw-mic-01` ($X=4.95\text{m}, Y=18.0\text{m}$).
   Free-field distance decay: $20 \log_{10}(2.793 / 1.0) \approx 8.92\text{ dB}$.
   $52.4\text{ dB} - 8.92\text{ dB} = 43.48\text{ dB}$. Combined with background energy, this evaluated to **44.1 dB**.
5. **Source Annotation Rendering (`AcousticHeatmapLayer2D.tsx`)**:
   The marker tag rendered `${Math.round(src.measurementLevelDb)}dB`, producing `ESP32 MIC 52dB`.

### 1.2 Corrections Applied:
1. **Mathematical Exclusion**:
   In `estimateSoundLevelFromSource`, `estimateTotalSoundLevelAtPoint`, and `generateAcousticHeatmapRaster`, hardware sources that are `UNCALIBRATED` or lack `isVerifiedSpl: true` or are not `ACTIVE` are **strictly excluded** from emitting acoustic energy into the spatial field.
2. **Badge Relabeling**:
   In `AcousticHeatmapLayer2D.tsx`, `src-hw-mic-01` is rendered with:
   - Label: `ESP32 MIC`
   - Value: `RAW (UNCAL)` in muted slate text
   - Suffix: **No "dB" or "dB SPL" suffix**.
   - Radiating Wave Rings: **Suppressed**. Standby microphones do not radiate acoustic energy.
3. **Corrected Seat 1 Calculation**:
   With `src-hw-mic-01` excluded, seat `FL01-ZNA-S001` evaluates to **35.1 dB · ESTIMATED** (reflecting only faint background acoustic leakage from Demo Pod A across two partition walls into the 32.0 dB quiet study ambient floor).

---

## 2. Out-of-Bounds Pointer Coordinate Mapping Audit

When the pointer hovers outside the configured 36.0m × 24.0m floor plate:

| Condition | Coordinate Example | Previous Behavior (Phase 4.1) | Corrected Behavior (Phase 4.1.1) |
|---|---|---|---|
| West Edge Breach | X = -3.00m, Y = 15.00m | Displayed raw negative meters | `(-3.0m, 15.0m) — Outside Floor Boundary` |
| East Edge Breach | X = 38.50m, Y = 12.00m | Displayed extrapolated coordinates | `(38.5m, 12.0m) — Outside Floor Boundary` |
| South Edge Breach | X = 18.00m, Y = -2.50m | Displayed raw negative meters | `(18.0m, -2.5m) — Outside Floor Boundary` |
| North Edge Breach | X = 18.00m, Y = 26.00m | Displayed extrapolated coordinates | `(18.0m, 26.0m) — Outside Floor Boundary` |
| Four Corners | (-5, -5), (40, -5), (40, 30), (-5, 30) | Extrapolated | `Outside Floor Boundary` across all corners |
| Decibel Readout | Any out-of-bounds point | Extrapolated or stale | **Sample cleared (null). No dB, no volume icon.** |
| Seat Hover Tooltip | Any out-of-bounds point | Stale tooltip could linger | **Immediately cleared (`setHoveredSeat(null)`).** |

Unit test `7. Phase 4.1.1 Audit: Pointer out-of-bounds boundary detection across 4 edges and corners` confirms deterministic rejection.

---

## 3. Seat Hover Tooltip Acoustic Provenance Audit

All 24 seats now strictly require an explicit provenance classification:
- **Unlabeled decibels are completely prohibited**: Every decibel string is qualified with its exact data source (`ESTIMATED`, `DEMO (SYNTH)`, or `Standby (Uncalibrated HW)`).
- **Hardware isolation preserved**: Prototype seats `FL01-ZNA-S001` and `FL01-ZNA-S002` remain `UNKNOWN / DISCONNECTED` with hardware badge `[HW]`.

---

## 4. Heatmap Spatial Interpolation & Boundary Validation

1. **Zone Boundaries**:
   The Jordan curve point-in-polygon containment test (`isPointInPolygon`) strictly confines zone-filtered rasterization. When `ZN-01A` is selected, all grid samples outside its 4-vertex polygon have alpha forced to 0.
2. **Wall Boundaries**:
   Ray-segment intersection computes Transmission Loss (16 dB for partition, 10 dB for acoustic glass) with cumulative attenuation capped at 50.0 dB to prevent unrealistic complete sound cutoff.
3. **Areas Without Valid Source Coverage**:
   Points distant from active sources naturally decay following the inverse-square law down to the zone's configured ambient noise floor (32.0 dB for Quiet Study, 40.0 dB for Stacks, 45.0 dB for Pods).
4. **No-Source Behavior**:
   When no valid acoustic sources exist for a given origin, the engine returns the ambient noise floor without NaN, division-by-zero, or raster artifacting.

---

## 5. Verification Suite & Build Status

### 5.1 Unit Tests (37/37 Passed)
```bash
> silentra-frontend@0.1.0 test
> tsx --test src/features/noise-monitoring/tests/*.test.ts

✔ Acoustic Alert Evaluation Engine with Hysteresis (7/7 passed)
✔ Acoustic Mathematics & Stability Engine (7/7 passed)
✔ 2D Acoustic Heatmap Generator (9/9 passed)
✔ Spatial Acoustic Propagation & Geometry Engine (7/7 passed)
✔ Acoustic Provenance & Calibration Integrity (7/7 passed)

ℹ tests 37
ℹ suites 5
ℹ pass 37
ℹ fail 0
```

### 5.2 Phase 3.0.1 Non-Regression Audit (11/11 Passed)
`python scratch/test_phase3_0_1_validation.py`: ALL CRITERIA PASSED: True.

### 5.3 Production Build
`npm run build`: Exit code 0, 0 TypeScript errors.
