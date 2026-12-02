import type { ReactElement } from "react";
import { render as renderComponent } from "@testing-library/react";
import { ApiRequestContext, type ApiRequest } from "./apiRequest";

// Component behavior uses fixture HTTP responses; access tests exercise the real boundary.
const fixtureRequest: ApiRequest = (url, options) => fetch(url, options);
export function render(ui: ReactElement) {
  return renderComponent(ui, {
    wrapper: ({ children }) => (
      <ApiRequestContext.Provider value={fixtureRequest}>
        {children}
      </ApiRequestContext.Provider>
    ),
  });
}
