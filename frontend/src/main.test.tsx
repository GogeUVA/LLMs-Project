import { expect, it, vi } from "vitest";
const { render } = vi.hoisted(() => ({ render: vi.fn() }));
vi.mock("react-dom/client", () => ({ createRoot: vi.fn(() => ({ render })) }));
it("issue #37 mounts the application in its root", async () => {
  const root = document.createElement("div");
  root.id = "root";
  document.body.append(root);
  await import("./main");
  const { createRoot } = await import("react-dom/client");
  expect(createRoot).toHaveBeenCalledWith(root);
  expect(render).toHaveBeenCalledOnce();
  expect(render.mock.calls[0][0].props.children.type.name).toBe("App");
  root.remove();
});
