"use client";

import { useEffect } from "react";
import { installTouchZoomGuard } from "../../utils/touch-zoom";

export default function TouchZoomGuard() {
  useEffect(() => installTouchZoomGuard(document), []);
  return null;
}
