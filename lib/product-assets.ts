// The optimized photos derive from the SHA-verified Square originals in
// wizelements/Gratog@8ec0a5f70b65804fc6a6b29b04baf7bc05fec2a5.
const merchantPhotos = {
  'kissed-by-gods': '/images/products/kissed-by-gods-square-v1.webp',
  supplemint: '/images/products/supplemint-square-v1.webp',
} as const;

export function getMerchantProductPhoto(slug: string | undefined) {
  return slug && Object.prototype.hasOwnProperty.call(merchantPhotos, slug)
    ? merchantPhotos[slug as keyof typeof merchantPhotos]
    : null;
}
