import { siteData } from "@/lib/site-data";

const SITE_URL = "https://www.wynwoodschoolofmusic.com";

export default function StructuredData() {
  const schema = {
    "@context": "https://schema.org",
    "@type": ["MusicSchool", "LocalBusiness"],
    "@id": `${SITE_URL}#organization`,
    name: siteData.name,
    url: SITE_URL,
    logo: `${SITE_URL}/icon.png`,
    image: `${SITE_URL}/og-image.png`,
    telephone: `+1-${siteData.phone}`,
    email: siteData.email,
    priceRange: "$$",
    description:
      "After-school and weekend music school in Miami's Wynwood Art District offering private music lessons for ages 6+ and band programs for ages 8+.",
    hasOfferCatalog: {
      "@type": "OfferCatalog",
      name: "Programs & Pricing",
      itemListElement: [
        {
          "@type": "Offer",
          name: "Private lessons, 30 minutes, 1x/week",
          itemOffered: {
            "@type": "Service",
            name: "Private music lessons (30 minutes, 1x/week)",
          },
          price: 210,
          priceCurrency: "USD",
          priceSpecification: {
            "@type": "UnitPriceSpecification",
            price: 210,
            priceCurrency: "USD",
            unitText: "per month",
            referenceQuantity: {
              "@type": "QuantitativeValue",
              value: 1,
              unitCode: "MON",
            },
          },
        },
        {
          "@type": "Offer",
          name: "Private lessons, 45 minutes, 1x/week",
          itemOffered: {
            "@type": "Service",
            name: "Private music lessons (45 minutes, 1x/week)",
          },
          price: 250,
          priceCurrency: "USD",
          priceSpecification: {
            "@type": "UnitPriceSpecification",
            price: 250,
            priceCurrency: "USD",
            unitText: "per month",
            referenceQuantity: {
              "@type": "QuantitativeValue",
              value: 1,
              unitCode: "MON",
            },
          },
        },
        {
          "@type": "Offer",
          name: "Private lessons, 60 minutes, 1x/week",
          itemOffered: {
            "@type": "Service",
            name: "Private music lessons (60 minutes, 1x/week)",
          },
          price: 290,
          priceCurrency: "USD",
          priceSpecification: {
            "@type": "UnitPriceSpecification",
            price: 290,
            priceCurrency: "USD",
            unitText: "per month",
            referenceQuantity: {
              "@type": "QuantitativeValue",
              value: 1,
              unitCode: "MON",
            },
          },
        },
        {
          "@type": "Offer",
          name: "Private lessons, 90 minutes, 1x/week",
          itemOffered: {
            "@type": "Service",
            name: "Private music lessons (90 minutes, 1x/week)",
          },
          price: 410,
          priceCurrency: "USD",
          priceSpecification: {
            "@type": "UnitPriceSpecification",
            price: 410,
            priceCurrency: "USD",
            unitText: "per month",
            referenceQuantity: {
              "@type": "QuantitativeValue",
              value: 1,
              unitCode: "MON",
            },
          },
        },
        {
          "@type": "Offer",
          name: "Band programs, weekly 90-minute rehearsal",
          description:
            "Weekly 90-minute band rehearsal. Private lessons required.",
          itemOffered: {
            "@type": "Service",
            name: "Band programs (weekly 90-minute rehearsal)",
          },
          price: 225,
          priceCurrency: "USD",
          priceSpecification: {
            "@type": "UnitPriceSpecification",
            price: 225,
            priceCurrency: "USD",
            unitText: "per month",
            referenceQuantity: {
              "@type": "QuantitativeValue",
              value: 1,
              unitCode: "MON",
            },
          },
        },
        {
          "@type": "Offer",
          name: "Free 30-minute private trial lesson",
          itemOffered: {
            "@type": "Service",
            name: "Free 30-minute private trial lesson",
          },
          price: 0,
          priceCurrency: "USD",
        },
      ],
    },
    address: {
      "@type": "PostalAddress",
      streetAddress: siteData.address.street,
      addressLocality: siteData.address.city,
      addressRegion: siteData.address.state,
      postalCode: siteData.address.zip,
      addressCountry: "US",
    },
    areaServed: [
      { "@type": "City", name: "Miami" },
      { "@type": "AdministrativeArea", name: "Miami-Dade County" },
    ],
    openingHoursSpecification: [
      {
        "@type": "OpeningHoursSpecification",
        dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday"],
        opens: "14:00",
        closes: "21:00",
      },
      {
        "@type": "OpeningHoursSpecification",
        dayOfWeek: "Friday",
        opens: "14:00",
        closes: "19:30",
      },
      {
        "@type": "OpeningHoursSpecification",
        dayOfWeek: "Sunday",
        opens: "11:00",
        closes: "20:00",
      },
    ],
    sameAs: [
      siteData.social.facebook,
      siteData.social.instagram,
      siteData.social.youtube,
    ],
  };

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
    />
  );
}
