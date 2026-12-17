import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { PersonalFbBadge } from "@/components/PersonalFbBadge";
import { isPersonalFbOrder } from "@/utils/personalFb";

it.each(["Personal FB Account", " PERSONAL FB ACCOUNT ", "personal fb"])("highlights the personal source %s", (source) => {
  expect(isPersonalFbOrder({ source })).toBe(true);
  const html = renderToStaticMarkup(<PersonalFbBadge source={source} />);
  expect(html).toContain("👤 PERSONAL FB");
  expect(html).toContain("bg-violet-100");
});

it.each(["Business FB Page", "Walk-in", "Other", "", null, undefined])("omits the badge for %s", (source) => {
  expect(isPersonalFbOrder({ source })).toBe(false);
  expect(renderToStaticMarkup(<PersonalFbBadge source={source} />)).toBe("");
});

it("uses the bracketed marker in clean and print layouts", () => {
  const html = renderToStaticMarkup(<PersonalFbBadge source="Personal FB Account" clean />);
  expect(html).toContain("[PERSONAL FB]");
  expect(html).not.toContain("👤");
});
