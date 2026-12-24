import { useRef } from "react";
import { Toaster as Sonner, type ToasterProps } from "sonner";
import {
  CircleCheckIcon,
  InfoIcon,
  TriangleAlertIcon,
  OctagonXIcon,
  Loader2Icon,
} from "lucide-react";
import { useToastFocus } from "@/components/toast-focus";

// The theme comes from the caller (Arroxy paints its own; no next-themes).
const Toaster = ({ theme = "system", toastOptions, ...props }: ToasterProps) => {
  const stack = useRef<HTMLElement>(null);
  useToastFocus(stack);
  return (
    <Sonner
      ref={stack}
      theme={theme}
      className="toaster group"
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
          // Sonner names a font and a size of its own; the window's reach its toasts too.
          fontFamily: "inherit",
        } as React.CSSProperties
      }
      toastOptions={{
        ...toastOptions,
        classNames: {
          toast:
            "cn-toast !pe-10 !flex-wrap !text-[length:max(0.625rem,calc(0.8125rem*var(--text-scale,1)))]",
          // The room the words keep beside the buttons, which else go beneath.
          content: "!flex-[1_1_9rem]",
          // Inside the toast's end corner, not astride it.
          closeButton:
            "!start-auto !end-2 !top-1/2 !-translate-y-1/2 !transform-none !border-0 !bg-transparent hover:!bg-muted",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
