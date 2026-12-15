import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { DiagnosticsExportDialog } from "./DiagnosticsExportDialog";
import type { DiagnosticsPreview } from "../../domain/diagnostics/diagnostics-preview";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

const preview: DiagnosticsPreview = {
  includedByDefault: [
    { id: "build-metadata.json", label: "build-metadata.json" },
    { id: "logs/", label: "logs/ (optional)" },
  ],
  alwaysExcluded: ["document contents", "search queries"],
  logs: [{ name: "app.jsonl", sizeBytes: 128 }],
  includeLogsDefault: true,
};

describe("DiagnosticsExportDialog", () => {
  it("shows preview inclusions, exclusions, and include-logs toggle", () => {
    const onExport = vi.fn();
    render(
      <DiagnosticsExportDialog
        preview={preview}
        onExport={onExport}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByTestId("diagnostics-export-dialog")).toBeInTheDocument();
    expect(screen.getByTestId("diagnostics-preview-included")).toHaveTextContent(
      "build-metadata.json",
    );
    expect(screen.getByTestId("diagnostics-preview-excluded")).toHaveTextContent(
      "settings.privacy.bundle.queries",
    );
    const toggle = screen.getByTestId("diagnostics-include-logs");
    expect(toggle).toBeChecked();
    screen.getByTestId("diagnostics-export-confirm").click();
    expect(onExport).toHaveBeenCalledWith(true);
  });
});
