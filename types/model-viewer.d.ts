import type * as React from "react";

type ModelViewerElementProps = React.DetailedHTMLProps<
  React.HTMLAttributes<HTMLElement>,
  HTMLElement
> & {
  "auto-rotate"?: boolean | string;
  bounds?: string;
  "camera-orbit"?: string;
  "camera-controls"?: boolean | string;
  exposure?: string;
  "interaction-prompt"?: string;
  loading?: string;
  "shadow-intensity"?: string;
  src?: string;
};

declare global {
  namespace JSX {
    interface IntrinsicElements {
      "model-viewer": ModelViewerElementProps;
    }
  }
}

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "model-viewer": ModelViewerElementProps;
    }
  }
}

export {};
