/** Where the arrows on the road may lie, clear of the controls: CSS px from each edge of the viewer. */
export interface Room {
  top: number;
  right: number;
  bottom: number;
  left: number;
  /** Between the lower controls they may go lower. `left` and `right` are where that part begins and ends. */
  between?: { left: number; right: number; bottom: number };
}
