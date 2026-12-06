import { inject } from "@angular/core";
import { CanActivateFn, Router, Routes } from "@angular/router";
import { Store } from "./core/store";
const signedIn: CanActivateFn = () =>
  inject(Store).user() ? true : inject(Router).createUrlTree(["/login"]);
const guestOnly: CanActivateFn = () =>
  inject(Store).user() ? inject(Router).createUrlTree(["/app/home"]) : true;
const roles =
  (...allowed: string[]): CanActivateFn =>
  () =>
    allowed.includes(inject(Store).user()?.role || "")
      ? true
      : inject(Router).createUrlTree(["/app/home"]);
export const routes: Routes = [
  {
    path: "login",
    canActivate: [guestOnly],
    loadComponent: () => import("./pages/login").then((m) => m.Login),
  },
  {
    path: "app",
    canActivate: [signedIn],
    loadComponent: () => import("./pages/shell").then((m) => m.Shell),
    children: [
      {
        path: "home",
        loadComponent: () => import("./pages/home").then((m) => m.Home),
      },
      {
        path: "tasks",
        loadComponent: () => import("./pages/tasks").then((m) => m.Tasks),
      },
      {
        path: "tasks/new",
        canActivate: [roles("head")],
        loadComponent: () =>
          import("./pages/task-form").then((m) => m.TaskForm),
      },
      {
        path: "tasks/:id/edit",
        canActivate: [roles("head")],
        loadComponent: () => import("./pages/task-form").then((m) => m.TaskForm),
      },
      {
        path: "tasks/:id",
        loadComponent: () =>
          import("./pages/task-detail").then((m) => m.TaskDetail),
      },
      {
        path: "events",
        canActivate: [roles("head", "admin")],
        loadComponent: () => import("./pages/events").then((m) => m.Events),
      },
      {
        path: "events/:id",
        canActivate: [roles("head", "admin")],
        loadComponent: () =>
          import("./pages/event-detail").then((m) => m.EventDetail),
      },
      {
        path: "scan",
        canActivate: [roles("member")],
        loadComponent: () => import("./pages/scan").then((m) => m.Scan),
      },
      {
        path: "attendance",
        loadComponent: () =>
          import("./pages/attendance").then((m) => m.AttendancePage),
      },
      {
        path: "committees",
        loadComponent: () =>
          import("./pages/committees").then((m) => m.Committees),
      },
      {
        path: "reports",
        canActivate: [roles("head", "admin")],
        loadComponent: () => import("./pages/reports").then((m) => m.Reports),
      },
      {
        path: "sync",
        loadComponent: () => import("./pages/sync").then((m) => m.SyncPage),
      },
      {
        path: "analytics",
        canActivate: [roles("admin")],
        loadComponent: () => import("./pages/dashboard").then((m) => m.Dashboard),
      },
      {
        path: "accounts",
        canActivate: [roles("admin")],
        loadComponent: () => import("./pages/accounts").then((m) => m.Accounts),
      },
      {
        path: "more",
        loadComponent: () => import("./pages/more").then((m) => m.More),
      },
      { path: "", pathMatch: "full", redirectTo: "home" },
    ],
  },
  { path: "**", redirectTo: "app/home" },
];
