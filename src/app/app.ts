import { Component, inject } from "@angular/core";
import { IonApp, IonToast, IonRouterOutlet } from "@ionic/angular";
import { Store } from "./core/store";
@Component({
  selector: "app-root",
  standalone: true,
  imports: [IonApp, IonToast, IonRouterOutlet],
  template: `<ion-app
    ><ion-router-outlet /><ion-toast
      [isOpen]="!!store.message()"
      [message]="store.message()"
      [duration]="4000"
      position="top"
      (didDismiss)="store.message.set('')"
  /></ion-app>`,
})
export class App {
  store = inject(Store);
}
