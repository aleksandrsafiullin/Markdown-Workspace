/**
 * Owner-approved, build-time author profile data.
 *
 * This module deliberately contains no I/O or remote profile loading.  URLs
 * are accepted only when they are HTTPS and exactly match the approved values
 * compiled into the official build.
 */
export type AuthorProfileLinkId =
  "github" | "linkedin" | "website" | "travelTracker" | "grindpay";

export interface LocalizedAuthorText {
  readonly en: string;
  readonly ru: string;
}

export interface AuthorProfile {
  readonly displayName: string;
  readonly bio: LocalizedAuthorText;
  readonly links: Readonly<Partial<Record<AuthorProfileLinkId, string>>>;
}

export interface SafeAuthorProfileLink {
  readonly id: AuthorProfileLinkId;
  readonly href: string;
}

export const AUTHOR_PROFILE: AuthorProfile = Object.freeze({
  displayName: "Aleksandr Safiullin",
  bio: Object.freeze({
    en: "I'm the developer of Markdown Workspace. I also build apps for iPhone.",
    ru: "Я разработчик Markdown Workspace. Ещё я создаю приложения для iPhone.",
  }),
  links: Object.freeze({
    linkedin: "https://www.linkedin.com/in/asafiullin/",
    website: "https://safiullin.pro/",
    github: "https://github.com/aleksandrsafiullin",
    travelTracker:
      "https://apps.apple.com/kz/app/travel-residency-tracker/id6741759741",
    grindpay: "https://apps.apple.com/kz/app/grindpay-salary-expenses/id6760530740",
  }),
});

const APPROVED_AUTHOR_URLS: Readonly<Record<AuthorProfileLinkId, string>> =
  AUTHOR_PROFILE.links as Readonly<Record<AuthorProfileLinkId, string>>;

/** Return true only for an exact, owner-approved HTTPS profile URL. */
export function isApprovedAuthorUrl(id: AuthorProfileLinkId, value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && parsed.href === APPROVED_AUTHOR_URLS[id];
  } catch {
    return false;
  }
}

/**
 * Filter profile links before rendering. Missing, malformed, non-HTTPS, and
 * unapproved values are omitted rather than displayed as dead placeholders.
 */
export function getSafeAuthorLinks(
  profile: AuthorProfile = AUTHOR_PROFILE,
): readonly SafeAuthorProfileLink[] {
  const safeLinks: SafeAuthorProfileLink[] = [];
  for (const [id, value] of Object.entries(profile.links) as [
    AuthorProfileLinkId,
    string | undefined,
  ][]) {
    if (typeof value === "string" && isApprovedAuthorUrl(id, value)) {
      safeLinks.push({ id, href: value });
    }
  }
  return safeLinks;
}
