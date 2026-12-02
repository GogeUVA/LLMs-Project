import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import OrbitCarousel from "./OrbitCarousel";

let frame: FrameRequestCallback;
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function renderOrbit(paused = false) {
  vi.stubGlobal(
    "PointerEvent",
    class extends MouseEvent {
      pointerId: number;
      pointerType: string;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 1;
        this.pointerType = init.pointerType ?? "mouse";
      }
    },
  );
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1440);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(920);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      return (
        this.className === "orbit-content"
          ? {
              left: 270,
              right: 1170,
              top: 325,
              bottom: 595,
              width: 900,
              height: 270,
            }
          : {
              left: 0,
              right: 1440,
              top: 0,
              bottom: 920,
              width: 1440,
              height: 920,
            }
      ) as DOMRect;
    },
  );
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    frame = callback;
    return 10;
  });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  return render(
    <OrbitCarousel paused={paused}>
      <h1>Hero content</h1>
    </OrbitCarousel>,
  );
}
it("issue #41 renders one elliptical orbit around the hero without duplicate logo strips", () => {
  const { container, unmount } = renderOrbit();
  expect(screen.getAllByRole("link", { name: /Open meal chat/ })).toHaveLength(
    17,
  );
  expect(container.querySelector(".logo-track")).not.toBeInTheDocument();
  const first = screen.getByRole("link", {
    name: "Open meal chat — Jamal’s Chicken",
  });
  expect(first.style.transform).toContain("translate(");
  const original = first.style.transform;
  act(() => {
    frame(0);
    frame(100);
  });
  expect(first.style.transform).not.toBe(original);
  unmount();
  expect(window.cancelAnimationFrame).toHaveBeenCalled();
});
it("issue #41 freezes a paused orbit and brings keyboard-focused cards to the front", () => {
  renderOrbit(true);
  expect(window.requestAnimationFrame).not.toHaveBeenCalled();
  const final = screen.getByRole("link", {
    name: "Open meal chat — Got Dumplings",
  });
  fireEvent.focus(final);
  expect(final).toHaveAttribute("data-active", "");
  expect(final.style.zIndex).toBe("300");
  fireEvent.blur(final);
  expect(final).not.toHaveAttribute("data-active");
  fireEvent(window, new Event("resize"));
});
it("issue #41 pauses and enlarges a hovered logo without hijacking clicks", () => {
  renderOrbit();
  const first = screen.getByRole("link", {
    name: "Open meal chat — Jamal’s Chicken",
  });
  fireEvent.pointerEnter(first, { pointerType: "mouse" });
  expect(first).toHaveAttribute("data-active", "");
  fireEvent.pointerLeave(first, { pointerType: "mouse" });
  expect(first).not.toHaveAttribute("data-active");
  expect(first).toHaveAttribute("href", "#chat");
});

it("issue #41 drags with momentum and suppresses navigation after a drag", () => {
  const { container } = renderOrbit();
  const root = container.querySelector(".orbit-stage")!;
  const first = screen.getByRole("link", {
    name: "Open meal chat — Jamal’s Chicken",
  });
  const initial = first.style.transform;
  fireEvent.pointerMove(window, { pointerId: 1, clientX: 20, clientY: 20 });
  fireEvent.pointerDown(screen.getByRole("heading"), { button: 0 });
  expect(root).not.toHaveAttribute("data-dragging");
  fireEvent.pointerDown(root, { button: 2 });
  expect(root).not.toHaveAttribute("data-dragging");
  fireEvent.pointerDown(root, {
    button: 0,
    pointerId: 1,
    clientX: 100,
    clientY: 100,
  });
  fireEvent.pointerEnter(first, { pointerType: "mouse" });
  expect(first).not.toHaveAttribute("data-active");
  fireEvent.pointerMove(window, { pointerId: 2, clientX: 180, clientY: 100 });
  expect(first.style.transform).toBe(initial);
  fireEvent.pointerMove(window, { pointerId: 1, clientX: 180, clientY: 100 });
  expect(first.style.transform).not.toBe(initial);
  fireEvent.pointerUp(window, { pointerId: 1 });
  expect(root).not.toHaveAttribute("data-dragging");
  const afterDrag = first.style.transform;
  act(() => {
    frame(0);
    frame(16);
  });
  expect(first.style.transform).not.toBe(afterDrag);
  const click = new MouseEvent("click", { bubbles: true, cancelable: true });
  first.dispatchEvent(click);
  expect(click.defaultPrevented).toBe(true);
  const nativeDrag = new Event("dragstart", {
    bubbles: true,
    cancelable: true,
  });
  first.dispatchEvent(nativeDrag);
  expect(nativeDrag.defaultPrevented).toBe(true);
});

it("issue #41 preserves vertical touch scrolling and supports horizontal touch dragging", () => {
  const { container } = renderOrbit(true);
  const root = container.querySelector(".orbit-stage")!;
  const first = screen.getByRole("link", {
    name: "Open meal chat — Jamal’s Chicken",
  });
  fireEvent.pointerEnter(first, { pointerType: "touch" });
  expect(first).not.toHaveAttribute("data-active");
  const down = {
    button: 0,
    pointerId: 3,
    pointerType: "touch",
    clientX: 10,
    clientY: 10,
  };
  fireEvent.pointerDown(root, down);
  fireEvent.pointerMove(window, { ...down, clientX: 12, clientY: 12 });
  expect(root).toHaveAttribute("data-dragging");
  fireEvent.pointerMove(window, { ...down, clientX: 12, clientY: 70 });
  expect(root).not.toHaveAttribute("data-dragging");
  const initial = first.style.transform;
  fireEvent.pointerDown(root, down);
  fireEvent.pointerMove(window, { ...down, clientX: 80, clientY: 12 });
  expect(first.style.transform).not.toBe(initial);
  fireEvent.pointerCancel(window, down);
  expect(root).not.toHaveAttribute("data-dragging");
  fireEvent.pointerDown(root, down);
  fireEvent(window, new Event("blur"));
  expect(root).not.toHaveAttribute("data-dragging");
});

it("issue #41 hides location captions while preserving accessible logo names", () => {
  const { container } = renderOrbit(true);
  expect(container.querySelector(".orbit-label")).not.toBeInTheDocument();
  expect(
    screen.getByRole("img", { name: "The Halal Shack" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "Open meal chat — The Halal Shack" }),
  ).toHaveAttribute("href", "#chat");
});
