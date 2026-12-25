import { createRouter, createWebHistory, createWebHashHistory } from "vue-router"
import { useUserStore, usePermissionsStore } from "@/stores"
import { Permission } from "@/types/permissions"

const isElectron = window.location.protocol === "orbital:" || window.location.protocol === "file:"
const routerHistory = isElectron ? createWebHashHistory() : createWebHistory()

const router = createRouter({
  history: routerHistory,
  routes: [
    {
      path: "/",
      name: "home",
      component: () => import("@/components/AppLayout.vue"),
    },
    {
      // A shared gallery theme (services/theme/links.ts): open it in settings.
      path: "/themes/:id",
      redirect: (to) => ({ path: "/", query: { theme: String(to.params.id) } }),
    },
    {
      path: "/download",
      name: "download",
      component: () => import("@/views/DownloadView.vue"),
    },
    {
      // Public: linked from registration and usable as the store privacy URL.
      path: "/legal/:doc(terms|privacy)",
      name: "legal",
      component: () => import("@/views/LegalView.vue"),
    },
    {
      // Public: an official bot's privacy policy, linked from its profile.
      path: "/legal/bots/:bot",
      name: "bot-policy",
      component: () => import("@/views/BotPolicyView.vue"),
    },
    {
      path: "/legal",
      redirect: "/legal/terms",
    },
    {
      // Public: opened from the emails, possibly on a device that isn't signed in.
      path: "/verify-email",
      name: "verify-email",
      component: () => import("@/views/VerifyEmailView.vue"),
    },
    {
      path: "/reset-password",
      name: "reset-password",
      component: () => import("@/views/ResetPasswordView.vue"),
    },
    {
      // Public: confirm link mailed to the new address of an email change.
      path: "/confirm-email",
      name: "confirm-email",
      component: () => import("@/views/VerifyEmailView.vue"),
      props: { mode: "change" },
    },
    {
      // Public: "this wasn't me" link mailed to the old address.
      path: "/restore-email",
      name: "restore-email",
      component: () => import("@/views/ResetPasswordView.vue"),
      props: { mode: "restore" },
    },
    {
      path: "/admin",
      name: "admin",
      component: () => import("@/views/AdminPanel.vue"),
      // Anyone with a permission managed there (roles, shared content).
      // The backend authorizes every admin API call independently.
      meta: { requiresAdminPanel: true },
    },
    {
      // Runs the instance; opened by the superadmin key, not by an account.
      // Linked from nowhere in the app.
      path: "/superadmin",
      name: "superadmin",
      component: () => import("@/views/SuperadminConsole.vue"),
    },
    {
      // Storage page for text channel attachments; opened in its own tab.
      path: "/files",
      name: "files",
      component: () => import("@/views/MyFilesView.vue"),
      meta: { requiresAuth: true },
    },
    {
      path: "/auth/callback",
      name: "auth-callback",
      alias: "/auth/callback/",
      component: () => import("@/views/AuthCallback.vue"),
    },
  ],
})

// Navigation guard to protect admin routes
router.beforeEach(async (to, _from, next) => {
  const userStore = useUserStore()

  // A protected page opened directly (e.g. /files in a new tab) runs this
  // guard before anything has restored the session from storage.
  if ((to.meta.requiresAuth || to.meta.requiresAdminPanel) && !userStore.isAuthenticated) {
    await userStore.loadUserFromStorage()
  }

  if (to.meta.requiresAuth && (!userStore.isAuthenticated || userStore.isGuest)) {
    next("/")
    return
  }

  if (to.meta.requiresAdminPanel) {
    if (!userStore.isAuthenticated) {
      next("/")
      return
    }
    const permissionsStore = usePermissionsStore()
    if (!permissionsStore.loaded) {
      await permissionsStore.loadMine()
    }
    if (
      !permissionsStore.can(Permission.ManageRoles) &&
      !permissionsStore.can(Permission.ManageAudio) &&
      !permissionsStore.can(Permission.ManageSoundboard) &&
      !permissionsStore.can(Permission.ManageEmojis) &&
      !permissionsStore.can(Permission.ManageThemes)
    ) {
      next("/")
      return
    }
  }

  next()
})

export default router
