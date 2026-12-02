export type OrbitBounds = {
  left: number;
  right: number;
  top: number;
  bottom: number;
};
export type OrbitLayout = {
  radiusX: number;
  front: number;
  back: number;
  cardWidth: number;
};

function depthScale(depth: number, radius: number) {
  return (0.72 * 1400) / (1400 - depth * radius * 0.9);
}

// Fit both halves independently so the headline and CTA stay clear at every angle.
export function createOrbitLayout(
  width: number,
  height: number,
  avoid: OrbitBounds | OrbitBounds[],
  count: number,
): OrbitLayout {
  const exclusions = Array.isArray(avoid) ? avoid : [avoid];
  const phone = width < 700;
  const radiusX = phone
    ? Math.min(width * 1.05, 480)
    : Math.min(width * 0.44, 700);
  const initialWidth = phone
    ? Math.min(164, width * 0.44)
    : Math.max(96, Math.min(172, height * 0.2));
  const samples = Math.max(240, count * 32);
  function fits(radius: number, front: boolean, cardWidth: number) {
    for (let sample = 0; sample <= samples; sample++) {
      const angle = (sample / samples) * Math.PI * 2;
      const depth = Math.cos(angle);
      if (depth > 0 !== front) continue;
      const scale = depthScale(depth, radiusX);
      const x = Math.sin(angle) * radiusX;
      const y = depth * radius;
      const left = x - (cardWidth * 1.3 * scale) / 2;
      const right = x + (cardWidth * 1.3 * scale) / 2;
      const top = y - (cardWidth * 1.4 * scale) / 2 - 22;
      const bottom = y + (cardWidth * 1.4 * scale) / 2;
      if (top < -height / 2 + 16 || bottom > height / 2 - 16) return false;
      if (
        exclusions.some(
          (bounds) =>
            right > bounds.left - 16 &&
            left < bounds.right + 16 &&
            bottom > bounds.top - 16 &&
            top < bounds.bottom + 16,
        )
      )
        return false;
    }
    return true;
  }
  function findRadius(front: boolean, cardWidth: number) {
    for (let radius = 30; radius <= height / 2; radius += 3) {
      if (fits(radius, front, cardWidth)) return radius;
    }
    return null;
  }
  for (let cardWidth = initialWidth; cardWidth >= 80; cardWidth -= 4) {
    const front = findRadius(true, cardWidth);
    const back = findRadius(false, cardWidth);
    if (front !== null && back !== null)
      return { radiusX, front, back, cardWidth };
  }
  return { radiusX, front: height * 0.34, back: height * 0.34, cardWidth: 80 };
}

// Keep the accepted ellipse and logo size independent of headline word widths.
export function stabilizeOrbitLayout(
  layout: OrbitLayout,
  width: number,
  height: number,
): OrbitLayout {
  return {
    ...layout,
    cardWidth: Math.min(
      layout.cardWidth,
      width < 700 ? 120 : 124,
      Math.max(80, Math.round(height * 0.135)),
    ),
    front: Math.max(layout.front, Math.round(height * 0.362)),
    back: Math.max(layout.back, Math.round(height * 0.3)),
  };
}

export function orbitCardPosition(
  index: number,
  phase: number,
  count: number,
  layout: OrbitLayout,
) {
  const angle = phase + (index / count) * Math.PI * 2;
  const depth = Math.cos(angle);
  const visibility = (depth + 1) / 2;
  return {
    x: Math.sin(angle) * layout.radiusX,
    y: depth * (depth > 0 ? layout.front : layout.back),
    scale: depthScale(depth, layout.radiusX),
    opacity: 0.35 + 0.65 * visibility,
    blur: depth > 0 ? 0 : (1 - visibility) * 2.2,
    saturation: 0.6 + 0.4 * visibility,
    zIndex:
      depth > 0
        ? 150 + Math.round(40 * depth)
        : 10 + Math.round(40 * visibility),
  };
}
