/**
 * SILENTRA — Centralized Coordinate Transformation Utility
 * 
 * Configured Coordinate System:
 * - World coordinate origin (0,0) is at the BOTTOM-LEFT corner of the floor.
 * - +X points horizontally to the right (East).
 * - +Y points vertically upwards (North).
 * - All dimensions and coordinates are in metric meters.
 * 
 * Screen / SVG mapping:
 * - Screen / SVG coordinates have (0,0) at the TOP-LEFT corner.
 * - sx = wx * scale + panX
 * - sy = (worldHeight - wy) * scale + panY
 */

export interface ViewportTransform {
  scale: number; // pixels per meter
  panX: number;  // horizontal pixel offset
  panY: number;  // vertical pixel offset
}

export interface Point2D {
  x: number;
  y: number;
}

export class CoordinateTransformer {
  private worldWidth: number;
  private worldHeight: number;

  constructor(worldWidth: number = 36.0, worldHeight: number = 24.0) {
    this.worldWidth = worldWidth;
    this.worldHeight = worldHeight;
  }

  /**
   * Convert world coordinates (meters, bottom-left origin) to screen/SVG pixels (top-left origin).
   */
  public worldToScreen(
    wx: number, 
    wy: number, 
    transform: ViewportTransform
  ): Point2D {
    const sx = wx * transform.scale + transform.panX;
    const sy = (this.worldHeight - wy) * transform.scale + transform.panY;
    return { x: sx, y: sy };
  }

  /**
   * Convert screen/SVG pixels to world coordinates (meters, bottom-left origin).
   */
  public screenToWorld(
    sx: number, 
    sy: number, 
    transform: ViewportTransform
  ): Point2D {
    const wx = (sx - transform.panX) / transform.scale;
    const wy = this.worldHeight - (sy - transform.panY) / transform.scale;
    return { 
      x: Number(wx.toFixed(3)), 
      y: Number(wy.toFixed(3)) 
    };
  }

  /**
   * Convert world dimension length (meters) to screen length (pixels).
   */
  public metersToPixels(meters: number, scale: number): number {
    return meters * scale;
  }

  /**
   * Convert screen length (pixels) to world length (meters).
   */
  public pixelsToMeters(pixels: number, scale: number): number {
    return pixels / scale;
  }

  /**
   * Compute initial transform to fit the entire floor within a given viewport container.
   */
  public computeFitTransform(
    viewportWidth: number,
    viewportHeight: number,
    paddingPx: number = 40
  ): ViewportTransform {
    if (viewportWidth <= 0 || viewportHeight <= 0) {
      return { scale: 25, panX: paddingPx, panY: paddingPx };
    }

    const availableWidth = Math.max(100, viewportWidth - paddingPx * 2);
    const availableHeight = Math.max(100, viewportHeight - paddingPx * 2);

    const scaleX = availableWidth / this.worldWidth;
    const scaleY = availableHeight / this.worldHeight;
    const scale = Math.min(scaleX, scaleY);

    const floorRenderWidth = this.worldWidth * scale;
    const floorRenderHeight = this.worldHeight * scale;

    const panX = (viewportWidth - floorRenderWidth) / 2;
    const panY = (viewportHeight - floorRenderHeight) / 2;

    return { scale, panX, panY };
  }

  /**
   * Compute transform centered at a specific scale (e.g. standard 15 px/m reference scale).
   */
  public computeCenteredTransform(
    viewportWidth: number,
    viewportHeight: number,
    targetScale: number = 15.0
  ): ViewportTransform {
    if (viewportWidth <= 0 || viewportHeight <= 0) {
      return { scale: targetScale, panX: 40, panY: 40 };
    }
    const floorRenderWidth = this.worldWidth * targetScale;
    const floorRenderHeight = this.worldHeight * targetScale;
    const panX = (viewportWidth - floorRenderWidth) / 2;
    const panY = (viewportHeight - floorRenderHeight) / 2;
    return { scale: targetScale, panX, panY };
  }

  /**
   * Format world coordinates for CAD readout.
   */
  public formatCoordinates(wx: number, wy: number): string {
    return `X: ${wx.toFixed(2)}m, Y: ${wy.toFixed(2)}m`;
  }
}
