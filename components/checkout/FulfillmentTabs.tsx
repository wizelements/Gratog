
'use client';

/**
 * FulfillmentTabs - Adaptive fulfillment type selector
 * Selects scheduled pickup, local delivery or Georgia shipping for regular orders.
 */

import { motion } from 'framer-motion';
import { MapPin, Truck, Package } from 'lucide-react';
import { FulfillmentType } from '@/stores/checkout';

interface FulfillmentTabsProps {
  selected: FulfillmentType;
  onChange: (type: FulfillmentType) => void;
}

const TABS = [
  { value: 'pickup' as FulfillmentType, label: 'Scheduled pickup', icon: MapPin, description: 'Browns Mill on Mondays' },
  { value: 'delivery' as FulfillmentType, label: 'Delivery', icon: Truck, description: 'Atlanta-area only' },
  { value: 'shipping' as FulfillmentType, label: 'Shipping', icon: Package, description: 'Eligible Georgia addresses' },
];

export default function FulfillmentTabs({ selected, onChange }: FulfillmentTabsProps) {
  return (
    <div className="grid grid-cols-1 gap-3 rounded-xl bg-stone-100 p-1 sm:grid-cols-3">
      {TABS.map(({ value, label, icon: Icon, description }) => {
        const isSelected = selected === value;
        return (
          <button
            type="button"
            key={value}
            onClick={() => onChange(value)}
            aria-pressed={isSelected}
            className="relative min-h-24 rounded-lg px-3 py-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-700"
          >
            {isSelected && (
              <motion.div
                layoutId="fulfillment-tab"
                className="absolute inset-0 rounded-lg bg-white shadow-md"
                transition={{ type: 'spring', bounce: 0.2, duration: 0.4 }}
              />
            )}
            <span className="relative z-10 flex flex-col items-center gap-2">
              <Icon className="size-6 text-emerald-700" aria-hidden="true" />
              <span className="text-sm font-medium text-stone-950">{label}</span>
              <span className="text-xs text-stone-600">{description}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
