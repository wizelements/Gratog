import { records } from '@/lib/db/records.mjs';

export interface IMarketSchedule {
  name: string;
  address: string;
  coordinates: {
    lat: number;
    lng: number;
  };
  hours: {
    open: string; // 24h format "09:00"
    close: string; // 24h format "14:00"
  };
  days: string[]; // ["Saturday", "Sunday"]
  timezone: string; // "America/New_York"
  contactPhone?: string;
  parkingInfo?: string;
  photoUrl?: string;
  description?: string;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export default records('marketschedules',{timezone:'America/New_York',isActive:true});
