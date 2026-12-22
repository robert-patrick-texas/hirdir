import type { DetailedHTMLProps, HTMLAttributes } from "react";

declare global {
  /** The version of `web/package.json` when the page was built (P-231). */
  const __HIRDIR_VERSION__: string;
}

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      /** The theme button and its menu. public/themes/theme.js makes both (P-395). */
      "theme-menu": DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement>;
    }
  }
}
