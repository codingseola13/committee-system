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
import { AfterViewInit, Directive, ElementRef, Pipe, PipeTransform, inject } from "@angular/core";

// Ionic 9 ion-searchbar hardcodes aria-label="search text" on its inner <input>
// and only forwards ['lang', 'dir']. Forward the host's descriptive aria-label
// onto the native input so assistive tech announces the specific search scope.
@Directive({ selector: "ion-searchbar[aria-label]", standalone: true })
export class SearchbarA11yDirective implements AfterViewInit {
  private el = inject(ElementRef<HTMLElement & { getInputElement?: () => Promise<HTMLInputElement> }>);
  async ngAfterViewInit() {
    const host = this.el.nativeElement;
    const label = host.getAttribute("aria-label")?.trim();
    if (!label) return;
    const apply = async () => {
      const input = typeof host.getInputElement === "function"
        ? await host.getInputElement().catch(() => null)
        : host.querySelector("input");
      if (input) input.setAttribute("aria-label", label);
    };
    await apply();
    // Re-apply after Ionic's Stencil hydration finishes if not mounted on first pass.
    if (typeof (host as any).componentOnReady === "function") {
      await (host as any).componentOnReady().catch(() => undefined);
      await apply();
    }
  }
}

@Pipe({ name: "manila", standalone: true })
export class ManilaPipe implements PipeTransform {
  transform(value: string | undefined, format = "short"): string {
    if (!value) return "Not yet synced";
    const date = new Date(value);
    if (isNaN(date.getTime())) return "-";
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
  SearchbarA11yDirective,
] as const;
