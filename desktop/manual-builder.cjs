// Unpacked manual build. It has a separate application identity and no release feed.
module.exports = {
  appId: "com.albarque.open",
  productName: "Albarque Open",
  executableName: "albarque-open",
  directories: { output: "dist-desktop" },
  publish: null,
  files: [
    "package.json", "next.config.mjs", "desktop/**/*", "src/lib/email-css-inliner.mjs",
    "!desktop/oauth-clients.json", "!desktop/generated/**", "!desktop/**/*.test.mjs",
    ".next/**/*", "!.next/cache/**", "!.next/trace", "!.next/types/**",
    "public/**/*", "messages/**/*", "db/migrations/*.sql"
  ],
  extraResources: [
    { from: "LICENSE", to: "licenses/Albarque/LICENSE.txt" },
    { from: "src/components/landing/fonts/OFL.txt", to: "licenses/Fraunces/LICENSE.txt" },
    { from: "third-party-notices", to: "licenses/dependencies" }
  ],
  asar: true,
  asarUnpack: ["**/node_modules/@img/sharp-libvips-linux*/lib/*.so*"],
  electronFuses: {
    runAsNode: false,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    enableCookieEncryption: true,
    onlyLoadAppFromAsar: true,
    enableEmbeddedAsarIntegrityValidation: true,
    grantFileProtocolExtraPrivileges: false
  },
  win: { icon: "desktop/icons/albarque.ico" },
  linux: { category: "Office", icon: "desktop/icons" }
};
