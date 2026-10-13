import type { JSX } from "preact";

const base = {
  width: 16,
  height: 16,
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  "stroke-width": 1.5,
  "stroke-linecap": "round",
  "stroke-linejoin": "round",
  "aria-hidden": true,
} as const;

export function CloseIcon(): JSX.Element {
  return (
    <svg {...base}>
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  );
}

export function PlusIcon(): JSX.Element {
  return (
    <svg {...base}>
      <path d="M8 3.5v9M3.5 8h9" />
    </svg>
  );
}

export function UploadIcon(): JSX.Element {
  return (
    <svg {...base}>
      <path d="M8 10V2.5M5 5.5l3-3 3 3" />
      <path d="M2.5 10.5v3h11v-3" stroke-linejoin="miter" />
    </svg>
  );
}

export function ImageIcon(): JSX.Element {
  return (
    <svg {...base}>
      <rect x="2" y="2.5" width="12" height="11" stroke-linejoin="miter" />
      <circle cx="5.75" cy="6" r="1.25" />
      <path d="M14 10.5l-3.5-3.5L4 13.5" />
    </svg>
  );
}

export function FitIcon(): JSX.Element {
  return (
    <svg {...base}>
      <path d="M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3" />
      <circle cx="8" cy="8" r="2" />
    </svg>
  );
}

export function ShrinkIcon(): JSX.Element {
  return (
    <svg {...base}>
      <path d="M4 11.5h8" />
    </svg>
  );
}

export function ExpandIcon(): JSX.Element {
  return (
    <svg {...base}>
      <path d="M3.5 9.5l4.5-4.5 4.5 4.5" />
    </svg>
  );
}

export function PlayIcon(): JSX.Element {
  return (
    <svg {...base}>
      <path d="M6 4.2v7.6L12.2 8z" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function PauseIcon(): JSX.Element {
  return (
    <svg {...base}>
      <path d="M5.5 4v8M10.5 4v8" />
    </svg>
  );
}

export function StepBackIcon(): JSX.Element {
  return (
    <svg {...base}>
      <path d="M9.5 4.5L5 8l4.5 3.5" />
    </svg>
  );
}

export function StepForwardIcon(): JSX.Element {
  return (
    <svg {...base}>
      <path d="M6.5 4.5L11 8l-4.5 3.5" />
    </svg>
  );
}

export function StarIcon(): JSX.Element {
  return (
    <svg {...base}>
      <path d="M8 2.2l1.75 3.6 3.95.55-2.87 2.77.7 3.93L8 11.2l-3.53 1.85.7-3.93L2.3 6.35l3.95-.55z" />
    </svg>
  );
}

export function LightbulbIcon(): JSX.Element {
  return (
    <svg {...base}>
      <path d="M6 11c0-1-.6-1.8-1.2-2.6a4 4 0 1 1 6.4 0c-.6.8-1.2 1.6-1.2 2.6zM6.5 13.5h3" />
    </svg>
  );
}
