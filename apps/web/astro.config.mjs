import { defineConfig, fontProviders } from "astro/config";

const font = (name, cssVariable, file) => ({
  name,
  cssVariable,
  provider: fontProviders.local(),
  fallbacks: ["serif"],
  options: { variants: [{ src: [file], weight: "400 900", style: "normal" }] },
});

export default defineConfig({
  site: "https://aek676.github.io",
  base: "/fbwg-online",
  trailingSlash: "always",
  compressHTML: true,
  fonts: [
    font("Cinzel", "--heading", "@fontsource-variable/cinzel/files/cinzel-latin-wght-normal.woff2"),
    font(
      "Alegreya",
      "--body",
      "@fontsource-variable/alegreya/files/alegreya-latin-wght-normal.woff2",
    ),
  ],
  devToolbar: { enabled: false },
});
