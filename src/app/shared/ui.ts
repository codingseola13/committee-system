import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { RouterLink, RouterLinkActive } from "@angular/router";
import {
  IonIcon,
  IonButton,
  IonSpinner,
  IonSearchbar,
  IonSegment,
  IonSegmentButton,
  IonLabel,
  IonModal,
  IonContent,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonButtons,
} from "@ionic/angular";
import { Pipe, PipeTransform } from "@angular/core";

@Pipe({ name: "manila", standalone: true })
export class ManilaPipe implements PipeTransform {
  transform(value: string | undefined, format = "short"): string {
    if (!value) return "Not yet synced";
    const date = new Date(value);
    if (isNaN(date.getTime())) return "—";
    const options: Intl.DateTimeFormatOptions =
      format === "time"
        ? { hour: "numeric", minute: "2-digit" }
        : format === "date"
          ? { month: "short", day: "numeric", year: "numeric" }
          : {
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            };
    return new Intl.DateTimeFormat("en-PH", {
      ...options,
      timeZone: "Asia/Manila",
    }).format(date);
  }
}
export const UI = [
  CommonModule,
  FormsModule,
  RouterLink,
  RouterLinkActive,
  IonIcon,
  IonButton,
  IonSpinner,
  IonSearchbar,
  IonSegment,
  IonSegmentButton,
  IonLabel,
  IonModal,
  IonContent,
  IonHeader,
  IonToolbar,
  IonTitle,
  IonButtons,
  ManilaPipe,
] as const;
