import type { Component } from "vue"

/** One section in the navigation of AdminLayout. */
export interface AdminTabDef<T extends string = string> {
  id: T
  label: string
  icon: Component
  group: string
}
