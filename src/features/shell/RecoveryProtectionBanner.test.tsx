import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { RecoveryProtectionBanner } from "./RecoveryProtectionBanner";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock("../../application/documents/document-store", () => ({
  useRecoveryProtectionStatus: vi.fn(),
}));

import { useRecoveryProtectionStatus } from "../../application/documents/document-store";

describe("RecoveryProtectionBanner", () => {
  it("renders only for aggregate unavailable", () => {
    vi.mocked(useRecoveryProtectionStatus).mockReturnValue({
      kind: "unavailable",
      reason: "io",
      retryable: true,
    });
    const { rerender } = render(<RecoveryProtectionBanner />);
    expect(screen.getByTestId("recovery-protection-banner")).toBeTruthy();
    expect(screen.getByText("files.recovery.unavailableBanner")).toBeTruthy();

    vi.mocked(useRecoveryProtectionStatus).mockReturnValue({
      kind: "pending",
      documentIds: ["a"],
    });
    rerender(<RecoveryProtectionBanner />);
    expect(screen.queryByTestId("recovery-protection-banner")).toBeNull();

    vi.mocked(useRecoveryProtectionStatus).mockReturnValue({ kind: "protected" });
    rerender(<RecoveryProtectionBanner />);
    expect(screen.queryByTestId("recovery-protection-banner")).toBeNull();

    vi.mocked(useRecoveryProtectionStatus).mockReturnValue({ kind: "disabled" });
    rerender(<RecoveryProtectionBanner />);
    expect(screen.queryByTestId("recovery-protection-banner")).toBeNull();
  });
});
