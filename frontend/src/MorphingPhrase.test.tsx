import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import MorphingPhrase from "./MorphingPhrase";

let frame: FrameRequestCallback;
const context = {
  clearRect: vi.fn(),
  setTransform: vi.fn(),
  drawImage: vi.fn(),
  fillText: vi.fn(),
  measureText: vi.fn((text: string) => ({
    width: text.length * 20,
    fontBoundingBoxAscent: 40,
    fontBoundingBoxDescent: 10,
  })),
  font: "",
  fillStyle: "",
  textAlign: "",
  textBaseline: "",
  imageSmoothingEnabled: true,
  letterSpacing: "",
};
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.values(context).forEach((value) => {
    if (typeof value === "function" && "mockClear" in value) value.mockClear();
  });
});
function setup() {
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    frame = callback;
    return 1;
  });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    context as unknown as CanvasRenderingContext2D,
  );
}
it("issue #41 pixelates the changing word while interpolating its actual width", () => {
  setup();
  const { rerender, unmount } = render(
    <MorphingPhrase word="your day" paused={false} />,
  );
  const word = screen.getByTestId("rotating-phrase");
  expect(word.style.width).toBe("160px");
  rerender(<MorphingPhrase word="your tastes" paused={false} />);
  act(() => {
    frame(0);
    frame(162.5);
  });
  expect(Number.parseFloat(word.style.width)).toBeGreaterThan(160);
  expect(Number.parseFloat(word.style.width)).toBeLessThan(220);
  expect(Number(word.dataset.block)).toBeGreaterThan(1);
  expect(context.fillText).toHaveBeenLastCalledWith(
    "your day",
    expect.any(Number),
    expect.any(Number),
  );
  act(() => {
    frame(325);
  });
  expect(context.fillText).toHaveBeenLastCalledWith(
    "your tastes",
    expect.any(Number),
    expect.any(Number),
  );
  act(() => {
    frame(650);
  });
  expect(word.style.width).toBe("220px");
  expect(word.dataset.block).toBe("1");
  expect(context.drawImage).toHaveBeenCalled();
  unmount();
  expect(window.cancelAnimationFrame).toHaveBeenCalled();
});
it("issue #41 provides readable text when animation is paused or canvas is unavailable", () => {
  setup();
  const { rerender } = render(<MorphingPhrase word="your day" paused={true} />);
  expect(screen.getByTestId("rotating-phrase")).toHaveAttribute(
    "data-ready",
    "false",
  );
  expect(window.requestAnimationFrame).not.toHaveBeenCalled();
  vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
  rerender(<MorphingPhrase word="your goals" paused={false} />);
  expect(screen.getByTestId("rotating-phrase")).toHaveTextContent("your goals");
  expect(screen.getByTestId("rotating-phrase")).toHaveAttribute(
    "data-ready",
    "false",
  );
});
it("issue #41 remeasures the headline word when viewport typography changes", () => {
  setup();
  render(<MorphingPhrase word="your day" paused={false} />);
  act(() => window.dispatchEvent(new Event("resize")));
  expect(context.measureText).toHaveBeenCalledWith("your day");
});
