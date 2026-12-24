import type { Metadata } from "next";
import CampPageClient from "./CampPageClient";
import { campFaqs } from "./faqs";
import BreadcrumbSchema from "@/components/BreadcrumbSchema";
import "./camp.css";

export const metadata: Metadata = {
  title: "Summer Music Camp in Miami (Ages 6+)",
  description:
    "Summer Music Performance Camp in Wynwood, Miami. Ages 6 and up. Live band training, professional instructors, Friday showcases. Early bird pricing until May 15.",
  alternates: { canonical: "/musicperformancecamp" },
};

export default function MusicPerformanceCampPage() {
  const faqSchema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: campFaqs.map((f) => ({
      "@type": "Question",
      name: f.q,
      acceptedAnswer: { "@type": "Answer", text: f.a },
    })),
  };

  return (
    <>
      <BreadcrumbSchema
        trail={[
          { name: "Home", path: "/" },
          { name: "Summer Camp", path: "/musicperformancecamp" },
        ]}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
      />
      <CampPageClient />
    </>
  );
}
