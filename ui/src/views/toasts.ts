import { Array } from "effect"
import type { Html } from "effect/ui/html"
import { ToastProvider, ToasterRelay } from "effect/ui/kit"

type ToastProviderParts = Parameters<Parameters<typeof ToastProvider>[1]["view"]>[0]
type ToastItem = ToastProviderParts["toasts"][number]

const toastTitle = <M>(h: Html.H<M>, toastProvider: ToastProviderParts, toast: ToastItem) => {
  if (toast.title === undefined) return false as const
  return toastProvider.title({ element: h.div.class("toast-title"), toast }).children(toast.title)
}

const toastDesc = <M>(h: Html.H<M>, toastProvider: ToastProviderParts, toast: ToastItem) => {
  if (toast.description === undefined) return false as const
  return toastProvider
    .description({ element: h.div.class("toast-desc"), toast })
    .children(toast.description)
}

export const ToastOverlay = <M>(h: Html.H<M>, toastProvider: ToastProviderParts) =>
  h.div(
    ToasterRelay(h, {}),
    toastProvider.viewport(h.div.class("toast-viewport")).children(
      Array.map(toastProvider.toasts, (toast) =>
        toastProvider.root({ element: h.div.class("toast-root"), toast }).children(
          toastProvider.content({ element: h.div, toast }).children(
            toastTitle(h, toastProvider, toast),
            toastDesc(h, toastProvider, toast),
          ),
          toastProvider.close({ element: h.button.class("toast-close"), toast }).children("×"),
        ),
      ),
    ),
  )

export { ToastProvider }
