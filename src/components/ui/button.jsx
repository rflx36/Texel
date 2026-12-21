import React from 'react'
import { Slot } from '@radix-ui/react-slot'
import { cva } from 'class-variance-authority'
import { twMerge } from 'tailwind-merge'
import { clsx } from 'clsx'
export const cn = (...values) => twMerge(clsx(values))
const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 rounded-lg font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-rose-300 disabled:pointer-events-none disabled:opacity-40 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        default: 'bg-primary text-[#30111e] hover:bg-[#ffb0c1]',
        outline: 'border border-line bg-panel hover:bg-hover',
        ghost: 'hover:bg-hover text-muted hover:text-white',
        secondary: 'bg-hover hover:bg-zinc-700',
        active: 'bg-primary/15 text-primary',
      },
      size: {
        default: 'h-9 px-3.5',
        lg: 'h-11 px-5 text-sm',
        sm: 'h-8 px-2.5 text-xs',
        icon: 'size-9',
        tiny: 'size-7',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
)
export const Button = React.forwardRef(
  ({ asChild, variant, size, className, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button'
    return (
      <Comp
        ref={ref}
        className={cn(buttonVariants({ variant, size }), className)}
        {...props}
      />
    )
  },
)
