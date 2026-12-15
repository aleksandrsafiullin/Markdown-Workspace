import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MissingDocumentBanner } from "./MissingDocumentBanner";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

describe("MissingDocumentBanner", () => {
  it("renders Recreate / Save As / Close actions", () => {
    const onRecreate = vi.fn();
    const onSaveAs = vi.fn();
    const onClose = vi.fn();
    render(
      <MissingDocumentBanner
        documentId="doc-1"
        onRecreate={onRecreate}
        onSaveAs={onSaveAs}
        onClose={onClose}
      />,
    );
    expect(screen.getByTestId("missing-document-banner")).toBeTruthy();
    fireEvent.click(screen.getByText("files.missing.recreate"));
    fireEvent.click(screen.getByText("files.missing.saveAs"));
    fireEvent.click(screen.getByText("files.missing.close"));
    expect(onRecreate).toHaveBeenCalledWith("doc-1");
    expect(onSaveAs).toHaveBeenCalledWith("doc-1");
    expect(onClose).toHaveBeenCalledWith("doc-1");
  });
});
