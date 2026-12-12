"use client";

import * as React from "react";
import { cn } from "@/lib/utils";

/** `row`: a label that wraps a row's control and text, whose text stays plain and selectable. */
function Label({ className, row, ...props }: React.ComponentProps<"label"> & { row?: boolean }) {
  return (
    <label
      data-slot="label"
      className={cn(
        "flex items-center gap-2 text-sm leading-none font-medium select-none",
        row && "leading-normal font-normal select-text",
        "group-data-[disabled=true]:pointer-events-none group-data-[disabled=true]:opacity-50 peer-disabled:cursor-not-allowed peer-disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}

export { Label };
