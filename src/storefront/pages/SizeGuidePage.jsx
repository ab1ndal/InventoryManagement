import React from "react";
import * as Tabs from "@radix-ui/react-tabs";
import StaticPage from "../components/StaticPage";
import {
  SizeGuideIntro,
  SizeGuideTable,
  SizeGuideHelp,
} from "../components/product/SizeGuideBody";
import MeasurementDiagram from "../components/product/MeasurementDiagram";
import { SIZE_GUIDES } from "./sizeGuideContent";

export default function SizeGuidePage() {
  return (
    <StaticPage
      title="Size Guide"
      seoDescription="How to measure and choose the right size at Bindal's Creation. Unsure? Message us on WhatsApp."
    >
      <Tabs.Root defaultValue="women">
        <Tabs.List aria-label="Size guide for" className="flex gap-6 border-b border-storefront-border mb-6">
          {Object.entries(SIZE_GUIDES).map(([group, { label }]) => (
            <Tabs.Trigger
              key={group}
              value={group}
              className="-mb-px pb-2 border-b-2 border-transparent text-[11px] font-sans font-medium tracking-[0.15em] uppercase text-storefront-muted hover:text-storefront-charcoal data-[state=active]:border-storefront-charcoal data-[state=active]:text-storefront-charcoal transition-colors cursor-pointer"
            >
              {label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>
        {Object.keys(SIZE_GUIDES).map((group) => (
          <Tabs.Content key={group} value={group}>
            <SizeGuideIntro group={group} />
            <SizeGuideTable group={group} />
          </Tabs.Content>
        ))}
      </Tabs.Root>

      <MeasurementDiagram />

      <SizeGuideHelp />
    </StaticPage>
  );
}
