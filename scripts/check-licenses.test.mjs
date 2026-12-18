// @vitest-environment node
import { describe, expect, it } from "vitest";
import { licenseAllowed } from "./check-licenses.mjs";

const allowed = new Set(["MIT", "Apache-2.0", "LGPL-3.0-or-later", "GPL-3.0-or-later"]);

describe("licenseAllowed", () => {
  it("accepts a listed license and rejects an unlisted one", () => {
    expect(licenseAllowed("MIT", allowed)).toBe(true);
    expect(licenseAllowed("SSPL-1.0", allowed)).toBe(false);
  });

  it("needs only one side of OR but both sides of AND", () => {
    expect(licenseAllowed("(MIT OR EUPL-1.1+)", allowed)).toBe(true);
    expect(licenseAllowed("Apache-2.0 AND LGPL-3.0-or-later", allowed)).toBe(true);
    expect(licenseAllowed("Apache-2.0 AND SSPL-1.0", allowed)).toBe(false);
  });

  it("keeps parentheses, so a required AND term still counts", () => {
    expect(licenseAllowed("(MIT OR Apache-2.0) AND GPL-2.0-only", allowed)).toBe(false);
    expect(licenseAllowed("(MIT OR SSPL-1.0) AND Apache-2.0", allowed)).toBe(true);
    expect(licenseAllowed("SSPL-1.0 OR MIT AND Apache-2.0", allowed)).toBe(true);
    expect(licenseAllowed("MIT AND SSPL-1.0 OR SSPL-1.0", allowed)).toBe(false);
  });

  it("rejects expressions it cannot parse", () => {
    expect(licenseAllowed("(MIT OR Apache-2.0", allowed)).toBe(false);
    expect(licenseAllowed("MIT AND", allowed)).toBe(false);
    expect(licenseAllowed("", allowed)).toBe(false);
    expect(licenseAllowed("GPL-2.0-only WITH Classpath-exception-2.0", allowed)).toBe(false);
  });

  it("reads a trailing plus as or-later", () => {
    expect(licenseAllowed("GPL-3.0+", allowed)).toBe(true);
    expect(licenseAllowed("GPL-2.0+", allowed)).toBe(false);
  });
});
