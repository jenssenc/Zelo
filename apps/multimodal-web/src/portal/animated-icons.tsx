'use client';

import { motion, useReducedMotion } from "motion/react";

export interface AnimatedIconProps {
  size?: number;
  strokeWidth?: number;
  className?: string;
}

const spring = { type: "spring", stiffness: 380, damping: 24 } as const;

export function PortalEnterIcon({ size = 15, strokeWidth = 1.85, className }: AnimatedIconProps) {
  const reduced = Boolean(useReducedMotion());
  return (
    <motion.svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      whileHover={reduced ? undefined : "hover"}
    >
      <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
      <motion.g
        variants={{ hover: { x: 2.2, transition: spring } }}
      >
        <polyline points="10 17 15 12 10 7" />
        <line x1="15" x2="3" y1="12" y2="12" />
      </motion.g>
    </motion.svg>
  );
}

export function DiagonalArrowIcon({ size = 15, strokeWidth = 1.85, className }: AnimatedIconProps) {
  const reduced = Boolean(useReducedMotion());
  return (
    <motion.svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      whileHover={reduced ? undefined : { x: 1.8, y: -1.8, transition: spring }}
    >
      <path d="M7 7h10v10" />
      <path d="M7 17 17 7" />
    </motion.svg>
  );
}

export function MoveRightIcon({ size = 16, strokeWidth = 1.85, className }: AnimatedIconProps) {
  const reduced = Boolean(useReducedMotion());
  return (
    <motion.svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      whileHover={reduced ? undefined : { x: 2.5, transition: spring }}
    >
      <path d="M18 8L22 12L18 16" />
      <path d="M2 12H22" />
    </motion.svg>
  );
}

export function MoveLeftIcon({ size = 16, strokeWidth = 1.85, className }: AnimatedIconProps) {
  const reduced = Boolean(useReducedMotion());
  return (
    <motion.svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      whileHover={reduced ? undefined : { x: -2.5, transition: spring }}
    >
      <path d="M6 8L2 12L6 16" />
      <path d="M2 12H22" />
    </motion.svg>
  );
}

export function ChevronGlideIcon({ size = 15, strokeWidth = 1.85, className }: AnimatedIconProps) {
  const reduced = Boolean(useReducedMotion());
  return (
    <motion.svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      whileHover={reduced ? undefined : { x: 2, transition: spring }}
    >
      <path d="m9 18 6-6-6-6" />
    </motion.svg>
  );
}
