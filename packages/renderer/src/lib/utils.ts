import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

/** Joins class names, the later Tailwind utility winning a conflict. */
export const cn = (...inputs: Array<ClassValue>) => twMerge(clsx(inputs));
