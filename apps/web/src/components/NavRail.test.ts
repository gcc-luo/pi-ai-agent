import { beforeEach, describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import NavRail from "./NavRail.vue";
import { useI18n } from "../i18n/index.js";

describe("NavRail", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    useI18n().setLocale("zh");
    vi.restoreAllMocks();
  });

  function mountNav(activeNav: "chat" | "model" | "skill-store" | "plugins" | "connectors" | "knowledge-base" | "experts" | "scheduled-tasks" | "channels" | "trash" = "chat") {
    return mount(NavRail, {
      props: { activeNav },
      global: {
        stubs: {
          SettingsDialog: true,
          UpdateDialog: true,
          CapabilityCategoryIcon: true,
        },
      },
    });
  }

  it("emits new-chat when clicking the top CTA button", async () => {
    const wrapper = mountNav("chat");
    await wrapper.get('[data-test="nav-new-chat"]').trigger("click");
    expect(wrapper.emitted("new-chat")).toHaveLength(1);
  });

  it("shows primary 4 items and keeps secondary tools collapsed by default", async () => {
    const wrapper = mountNav("chat");
    expect(wrapper.find('[data-test="nav-item-chat"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="nav-item-experts"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="nav-item-knowledge-base"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="nav-item-scheduled-tasks"]').exists()).toBe(true);

    const toggle = wrapper.get('[data-test="nav-more-tools"]');
    expect(toggle.attributes("aria-expanded")).toBe("false");
    expect(wrapper.get("#nav-more-items").attributes("style")).toContain("display: none");

    await toggle.trigger("click");
    expect(toggle.attributes("aria-expanded")).toBe("true");
    expect(wrapper.get("#nav-more-items").attributes("style") ?? "").not.toContain("display: none");
    expect(wrapper.find('[data-test="nav-item-model"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="nav-item-trash"]').exists()).toBe(true);
  });

  it("auto-expands more tools when a secondary route is active", () => {
    const wrapper = mountNav("model");
    expect(wrapper.get('[data-test="nav-more-tools"]').attributes("aria-expanded")).toBe("true");
    expect(wrapper.get("#nav-more-items").isVisible()).toBe(true);
    expect(wrapper.get('[data-test="nav-item-model"]').classes()).toContain("active");
  });
});
