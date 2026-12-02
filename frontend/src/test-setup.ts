import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";
afterEach(cleanup);

// JSDOM does not lay out text ranges; geometry is exercised with measured fixtures.
if (!Range.prototype.getClientRects) {
  Range.prototype.getClientRects = () =>
    Object.assign([], { item: () => null });
}

// Canvas rendering is checked with a drawing-context fixture and real-browser QA.
HTMLCanvasElement.prototype.getContext = (() =>
  null) as HTMLCanvasElement["getContext"];
