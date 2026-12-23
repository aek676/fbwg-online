import { defineConfig } from "astro/config";

export default defineConfig({
  site: "https://aek676.github.io",
  base: "/fbwg-online",
  // Makes import.meta.env.BASE_URL end with a slash, so links are just base + path.
  trailingSlash: "always",
  // The default removes the space between a word and a link on the next line.
  compressHTML: true,
  devToolbar: { enabled: false },
});
