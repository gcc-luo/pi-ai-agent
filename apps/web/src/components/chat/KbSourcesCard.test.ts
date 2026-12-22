import { beforeEach, describe, expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import KbSourcesCard from "./KbSourcesCard.vue";
import { useI18n } from "../../i18n/index.js";
import type { KbCitationMeta } from "../../utils/kb-context.js";

const sampleCitations: KbCitationMeta[] = [
  {
    localId: 1,
    chunkId: 10,
    kbId: "kb-1",
    fileId: "f-1",
    kbName: "test",
    fileName: "PRD.md",
    titlePath: "PRD > 1. 背景",
    pageStart: null,
    pageEnd: null,
  },
  {
    localId: 2,
    chunkId: 11,
    kbId: "kb-1",
    fileId: "f-1",
    kbName: "test",
    fileName: "PRD.md",
    titlePath: "PRD > 2. 架构",
    pageStart: null,
    pageEnd: null,
  },
  {
    localId: 3,
    chunkId: 12,
    kbId: "kb-1",
    fileId: "f-2",
    kbName: "test",
    fileName: "SLA.pdf",
    titlePath: "运维指标",
    pageStart: 2,
    pageEnd: 3,
  },
];

describe("KbSourcesCard", () => {
  beforeEach(() => {
    useI18n().setLocale("zh");
  });

  it("groups citations by document and emits selected citation on chip click", async () => {
    const wrapper = mount(KbSourcesCard, {
      props: { citations: sampleCitations, activeCitationId: 2 },
    });

    expect(wrapper.findAll('[data-test="kb-source-doc"]')).toHaveLength(2);
    expect(wrapper.get('[data-test="kb-sources-toggle"]').text()).toContain("2 份文档");
    expect(wrapper.get('[data-test="kb-sources-toggle"]').text()).toContain("3 处引用");
    expect(wrapper.get('[data-test="kb-source-chip-2"]').classes()).toContain("active");
    expect(wrapper.get('[data-test="kb-source-chip-1"]').text()).toContain("1. 背景");

    await wrapper.get('[data-test="kb-source-chip-3"]').trigger("click");
    expect(wrapper.emitted("select")?.[0]).toEqual([sampleCitations[2]]);
  });

  it("toggles body visibility when clicking header", async () => {
    const wrapper = mount(KbSourcesCard, {
      props: { citations: sampleCitations },
    });

    const toggle = wrapper.get('[data-test="kb-sources-toggle"]');
    expect(toggle.attributes("aria-expanded")).toBe("true");
    await toggle.trigger("click");
    expect(toggle.attributes("aria-expanded")).toBe("false");
    expect(wrapper.get(".kb-sources-body").attributes("style")).toContain("display: none");
  });
});
