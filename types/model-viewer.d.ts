import type * as React from "react";

declare global {
  namespace JSX {
    interface IntrinsicElements {
      "model-viewer": React.DetailedHTMLProps<
        React.HTMLAttributes<HTMLElement>,
        HTMLElement
      > & {
        "auto-rotate"?: boolean | string;
        "camera-controls"?: boolean | string;
        exposure?: string;
        "interaction-prompt"?: string;
        loading?: string;
        "shadow-intensity"?: string;
        src?: string;
      };
    }
  }
}

export {};
