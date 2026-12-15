import { describe, expect, it } from "vitest";
import {
  AUTHOR_PROFILE,
  getSafeAuthorLinks,
  isApprovedAuthorUrl,
  type AuthorProfile,
} from "./author-profile";

describe("author profile", () => {
  it("contains the owner-approved static identity and exact bios", () => {
    expect(AUTHOR_PROFILE.displayName).toBe("Aleksandr Safiullin");
    expect(AUTHOR_PROFILE.bio.en).toBe(
      "I'm the developer of Markdown Workspace. I also build apps for iPhone.",
    );
    expect(AUTHOR_PROFILE.bio.ru).toBe(
      "Я разработчик Markdown Workspace. Ещё я создаю приложения для iPhone.",
    );
    expect(getSafeAuthorLinks()).toEqual([
      { id: "linkedin", href: "https://www.linkedin.com/in/asafiullin/" },
      { id: "website", href: "https://safiullin.pro/" },
      { id: "github", href: "https://github.com/aleksandrsafiullin" },
      {
        id: "travelTracker",
        href: "https://apps.apple.com/kz/app/travel-residency-tracker/id6741759741",
      },
      {
        id: "grindpay",
        href: "https://apps.apple.com/kz/app/grindpay-salary-expenses/id6760530740",
      },
    ]);
  });

  it("rejects malicious, non-HTTPS, and altered profile URLs", () => {
    expect(isApprovedAuthorUrl("github", "javascript:alert(1)")).toBe(false);
    expect(
      isApprovedAuthorUrl(
        "travelTracker",
        "https://apps.apple.com/kz/app/travel-residency-tracker/id6741759741?utm_source=about",
      ),
    ).toBe(false);
    expect(
      isApprovedAuthorUrl(
        "grindpay",
        "https://apps.apple.com.evil.test/kz/app/grindpay-salary-expenses/id6760530740",
      ),
    ).toBe(false);
    expect(
      isApprovedAuthorUrl("linkedin", "http://www.linkedin.com/in/asafiullin/"),
    ).toBe(false);
    expect(
      isApprovedAuthorUrl(
        "website",
        "https://safiullin.pro/?utm_source=markdown-workspace",
      ),
    ).toBe(false);
  });

  it("omits missing and unapproved optional links", () => {
    const profile: AuthorProfile = {
      ...AUTHOR_PROFILE,
      links: {
        github: "javascript:alert(1)",
        linkedin: undefined,
        website: "https://safiullin.pro/",
      },
    };
    expect(getSafeAuthorLinks(profile)).toEqual([
      { id: "website", href: "https://safiullin.pro/" },
    ]);
  });
});
