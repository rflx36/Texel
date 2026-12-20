import React from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import * as T from '@radix-ui/react-tooltip'
import { X } from 'lucide-react'
import { Button } from './button'
export const Dialog = DialogPrimitive.Root,
  DialogTitle = DialogPrimitive.Title,
  DialogDescription = DialogPrimitive.Description
export function DialogContent({ children }) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/65 backdrop-blur-sm" />
      <DialogPrimitive.Content className="modal fixed z-50 top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-2xl p-6 border border-line bg-panel shadow-2xl">
        {children}
        <DialogPrimitive.Close asChild>
          <Button
            variant="ghost"
            size="icon"
            className="absolute top-4 right-4"
            aria-label="Close"
          >
            <X />
          </Button>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
}
export const TooltipProvider = T.Provider
export function Tip({ label, children }) {
  return (
    <T.Root>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal>
        <T.Content
          sideOffset={7}
          className="z-[100] bg-[#35373b] text-xs border border-white/10 shadow-xl px-3 py-2 rounded-md"
        >
          {label}
        </T.Content>
      </T.Portal>
    </T.Root>
  )
}
