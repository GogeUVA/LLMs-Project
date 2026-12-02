import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import Landing from "./Landing";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("issue #41 presents a general meal headline, clear signup CTA, and no superseded copy", () => {
  const { container } = render(<Landing />);
  expect(
    screen.getByRole("heading", {
      name: "Find meals for your day on Grounds.",
    }),
  ).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Get Started for Free" }),
  ).toHaveAttribute("href", "#signup");
  expect(container.textContent).not.toMatch(
    /What’s for lunch|What can I ask|Tell the chat what you’re looking for|Log food and check your daily nutrition|Set your goals and dietary needs|campus/i,
  );
  expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
});

it("issue #41 uses supplied logos as accessible links into protected meal chat", () => {
  render(<Landing />);
  const links = screen.getAllByRole("link", { name: /Open meal chat/ });
  expect(links).toHaveLength(17);
  expect(
    screen.getByRole("img", { name: "The Halal Shack" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("img", { name: "Got Dumplings" }),
  ).toBeInTheDocument();
  links.forEach((link) => expect(link).toHaveAttribute("href", "#chat"));
  expect(
    screen.getByRole("region", { name: "Food spots on Grounds" }),
  ).toBeInTheDocument();
});

it("issue #41 cycles the middle phrase and cleans up its timer", () => {
  vi.useFakeTimers();
  const { unmount } = render(<Landing />);
  expect(screen.getByTestId("rotating-phrase")).toHaveTextContent("your day");
  act(() => vi.advanceTimersByTime(3600));
  expect(screen.getByTestId("rotating-phrase")).toHaveTextContent("your goals");
  act(() => vi.advanceTimersByTime(3600));
  expect(screen.getByTestId("rotating-phrase")).toHaveTextContent(
    "your tastes",
  );
  act(() => vi.advanceTimersByTime(3600));
  expect(screen.getByTestId("rotating-phrase")).toHaveTextContent("your day");
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it("issue #41 honors reduced motion and responds to preference changes", () => {
  vi.useFakeTimers();
  let change!: (event: { matches: boolean }) => void;
  const remove = vi.fn();
  vi.stubGlobal(
    "matchMedia",
    vi.fn().mockReturnValue({
      matches: true,
      addEventListener: vi.fn((_, handler) => {
        change = handler;
      }),
      removeEventListener: remove,
    }),
  );
  const { unmount } = render(<Landing />);
  expect(
    screen.queryByRole("button", { name: "Pause animation" }),
  ).not.toBeInTheDocument();
  act(() => vi.advanceTimersByTime(7200));
  expect(screen.getByTestId("rotating-phrase")).toHaveTextContent("your day");
  act(() => change({ matches: false }));
  act(() => vi.advanceTimersByTime(3600));
  expect(screen.getByTestId("rotating-phrase")).toHaveTextContent("your goals");
  unmount();
  expect(remove).toHaveBeenCalledWith("change", change);
});

it("issue #41 removes playback controls and the menu note from the home page", () => {
  render(<Landing />);
  expect(
    screen.queryByRole("button", { name: /Pause animation|Resume animation/ }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByText(
      "Meal recommendations use the menu data available in the app.",
    ),
  ).not.toBeInTheDocument();
  expect(screen.getAllByText("Try Now")).toHaveLength(17);
});
