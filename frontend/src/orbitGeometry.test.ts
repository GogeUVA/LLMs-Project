import { expect, it } from "vitest";
import {
  createOrbitLayout,
  orbitCardPosition,
  stabilizeOrbitLayout,
} from "./orbitGeometry";

it("issue #41 positions front and back cards on an ellipse with perspective depth", () => {
  const layout = createOrbitLayout(
    1440,
    920,
    { left: -450, right: 450, top: -135, bottom: 135 },
    17,
  );
  const front = orbitCardPosition(0, 0, 17, layout);
  const back = orbitCardPosition(0, Math.PI, 17, layout);
  expect(front.x).toBeCloseTo(0);
  expect(front.y).toBeGreaterThan(0);
  expect(back.y).toBeLessThan(0);
  expect(front.scale).toBeGreaterThan(back.scale);
  expect(front.opacity).toBe(1);
  expect(back.opacity).toBeCloseTo(0.35);
  expect(back.blur).toBeCloseTo(2.2);
  expect(front.zIndex).toBeGreaterThan(back.zIndex);
  expect(orbitCardPosition(0, Math.PI * 2, 17, layout).x).toBeCloseTo(front.x);
});

it("issue #41 fits each orbit half around the readable hero and inside the viewport", () => {
  const cases = [
    {
      width: 1440,
      height: 920,
      avoid: [
        { left: -450, right: 450, top: -100, bottom: -20 },
        { left: -280, right: 280, top: 10, bottom: 75 },
        { left: -105, right: 105, top: 105, bottom: 160 },
      ],
    },
    {
      width: 375,
      height: 800,
      avoid: [
        { left: -165, right: 165, top: -120, bottom: 5 },
        { left: -172, right: 172, top: 25, bottom: 105 },
        { left: -105, right: 105, top: 135, bottom: 187 },
      ],
    },
  ];
  for (const { width, height, avoid } of cases) {
    const layout = createOrbitLayout(width, height, avoid, 17);
    expect(layout.radiusX).toBeGreaterThan(width * 0.4);
    for (let step = 0; step < 240; step++) {
      const position = orbitCardPosition(0, (step * Math.PI) / 120, 17, layout);
      const halfWidth = (layout.cardWidth * 1.3 * position.scale) / 2;
      const halfHeight = (layout.cardWidth * 1.4 * position.scale) / 2;
      const top = position.y - halfHeight - 22;
      const bottom = position.y + halfHeight;
      expect(top).toBeGreaterThanOrEqual(-height / 2 + 15);
      expect(bottom).toBeLessThanOrEqual(height / 2 - 15);
      for (const bounds of avoid) {
        expect(
          position.x + halfWidth <= bounds.left - 12 ||
            position.x - halfWidth >= bounds.right + 12 ||
            bottom <= bounds.top - 12 ||
            top >= bounds.bottom + 12,
        ).toBe(true);
      }
    }
  }
});

it("issue #41 uses safe compact geometry when the viewport cannot fit a complete orbit", () => {
  const layout = createOrbitLayout(
    320,
    300,
    { left: -145, right: 145, top: -140, bottom: 140 },
    17,
  );
  expect(layout.cardWidth).toBeGreaterThan(0);
  expect(Number.isFinite(orbitCardPosition(16, -90, 17, layout).scale)).toBe(
    true,
  );
});

it("issue #41 retains the accepted orbit size when the headline footprint changes", () => {
  const stable = stabilizeOrbitLayout(
    { radiusX: 633.6, front: 300, back: 200, cardWidth: 148 },
    1440,
    920,
  );
  expect(stable).toEqual({
    radiusX: 633.6,
    front: 333,
    back: 276,
    cardWidth: 124,
  });
  const phone = stabilizeOrbitLayout(
    { radiusX: 393.75, front: 327, back: 267, cardWidth: 96 },
    375,
    800,
  );
  expect(phone.cardWidth).toBe(96);
  expect(phone.front).toBe(327);
  expect(phone.back).toBe(267);
});
