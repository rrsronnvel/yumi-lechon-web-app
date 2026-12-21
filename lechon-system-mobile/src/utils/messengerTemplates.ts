export interface TemplateOrderItem {
  categoryName: string;
  quantity: number;
}

export interface TemplateOrderData {
  orderNumber?: string | number;
  customerName: string;
  targetDeliveryTime: string | Date;
  fulfillment: number; // 0 = Pickup, 1 = Delivery, 2 = Lalamove
  deliveryAddress?: string;
  landmark?: string | null;
  items: TemplateOrderItem[];
  freebiesSummary?: string | null;
  subtotal: number;
  deliveryFee: number;
  grandTotal: number;
  downpayment: number;
  balanceDue: number;
  remarks?: string;
}

export interface RiderInfo {
  name: string;
  phone?: string;
}

export const SOURCE_PILLS = [
  'Walk-in',
  'Business FB Page',
  'Personal FB Account',
  'Other',
] as const;

export const EVENT_TYPE_PILLS = [
  { id: 'Birthday', label: '🎂 Birthday' },
  { id: 'Anniversary', label: '🎉 Anniversary' },
  { id: 'Binyag', label: '👶 Binyag' },
  { id: 'Wedding', label: '💍 Wedding' },
  { id: 'Fiesta', label: '🎆 Fiesta' },
  { id: 'Corporate', label: '🏢 Corporate' },
  { id: 'Other', label: '✨ Other' },
] as const;

export const RIDER_DEPARTURE_NUDGE_PILLS = [
  { label: '-30m', minutes: -30 },
  { label: '-45m', minutes: -45 },
  { label: '-1h', minutes: -60 },
  { label: '-1h 30m', minutes: -90 },
  { label: '-2h', minutes: -120 },
] as const;

/**
 * 6-Tier Distance Departure Ladder Helper:
 * - Store Pickup (fulfillment === 0): 0 min offset (returns targetDeliveryTime)
 * - 0.0 – 2.9 km: -15 minutes
 * - 3.0 – 9.9 km: -30 minutes
 * - 10.0 – 15.0 km: -60 minutes (1 hr)
 * - 16.0 – 20.0 km: -75 minutes (1 hr 15m)
 * - 20.1 – 35.0 km: -90 minutes (1.5 hrs)
 * - > 35.0 km: -120 minutes (2 hrs)
 */
export const calculateRiderDepartureTime = (
  targetDeliveryTime: Date,
  distanceKm: number,
  fulfillment: number
): Date => {
  const baseTime = new Date(targetDeliveryTime.getTime());
  if (isNaN(baseTime.getTime())) {
    return new Date();
  }

  if (fulfillment === 0) {
    return baseTime;
  }

  const km = isNaN(distanceKm) || distanceKm < 0 ? 0 : distanceKm;
  let offsetMinutes = -15;

  if (km <= 2.9) {
    offsetMinutes = -15;
  } else if (km <= 9.9) {
    offsetMinutes = -30;
  } else if (km <= 15.0) {
    offsetMinutes = -60;
  } else if (km <= 20.0) {
    offsetMinutes = -75;
  } else if (km <= 35.0) {
    offsetMinutes = -90;
  } else {
    offsetMinutes = -120;
  }

  return new Date(baseTime.getTime() + offsetMinutes * 60 * 1000);
};

const formatDateTime = (dateVal: string | Date): string => {
  const d = new Date(dateVal);
  if (isNaN(d.getTime())) return String(dateVal);
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
};

export const groupItemsForReceipt = (
  items: { categoryName: string; quantity: number }[]
): { categoryName: string; quantity: number }[] => {
  const map = new Map<string, number>();
  for (const item of items) {
    const name = item.categoryName || "Lechon Order";
    map.set(name, (map.get(name) || 0) + (item.quantity || 1));
  }
  return Array.from(map.entries()).map(([categoryName, quantity]) => ({
    categoryName,
    quantity,
  }));
};

export const generateBookingConfirmation = (order: TemplateOrderData): string => {
  const fulfillmentLabels: Record<number, string> = {
    0: '🏪 Walk-in Store Pickup',
    1: '🚗 Freelance Delivery',
    2: '📦 Lalamove Courier (Customer Paid)',
  };

  const groupedItems = groupItemsForReceipt(order.items || []);
  const itemsList =
    groupedItems.length > 0
      ? groupedItems.map((i) => `• (${i.quantity}x) ${i.categoryName}`).join("\n")
      : "• Lechon Order";
  const freebiesLine = order.freebiesSummary?.trim()
    ? `\nFreebies: ${order.freebiesSummary.trim()}`
    : "";

  const addressLine = order.deliveryAddress?.trim()
    ? `📍 Address: ${order.deliveryAddress}`
    : '📍 Address: (Store Counter Handover)';

  const landmarkLine = order.landmark?.trim()
    ? `\n🧭 Landmark: ${order.landmark.trim()}`
    : '';

  const subtotal = Number(order.subtotal || 0);
  const deliveryFee = Number(order.deliveryFee || 0);
  const grandTotal = Number(order.grandTotal || 0);
  const downpayment = Number(order.downpayment || 0);
  const balanceDue = Number(order.balanceDue ?? Math.max(0, grandTotal - downpayment));

  return `🐷 YUMI'S LECHON - ORDER CONFIRMATION

Magandang araw po, ${order.customerName}! 
Kumpirmado na po ang inyong reservation:

📅 Target Date & Time: ${formatDateTime(order.targetDeliveryTime)}
📍 Fulfillment: ${fulfillmentLabels[order.fulfillment] || 'Delivery'}
${addressLine}${landmarkLine}

📋 ORDER SUMMARY:
${itemsList}${freebiesLine}
💰 FINANCIAL SUMMARY:
• Lechon & Items: ₱${subtotal.toLocaleString()}
• Delivery Fee: ₱${deliveryFee.toLocaleString()}
• Grand Total: ₱${grandTotal.toLocaleString()}
• Downpayment Received: ₱${downpayment.toLocaleString()}

👉 REMAINING BALANCE TO PAY: ₱${balanceDue.toLocaleString()}

Maraming salamat po sa pagtitiwala sa Yumi's Lechon! Kung mayroon po kayong karagdagang bilin, reply lang po rito.`;
};

export const generateVerificationReminder = (order: TemplateOrderData): string => {
  const groupedItems = groupItemsForReceipt(order.items || []);
  const itemsList =
    groupedItems.length > 0
      ? groupedItems.map((i) => `(${i.quantity}x) ${i.categoryName}`).join(", ")
      : "(1x) Lechon Order";

  const landmarkSuffix = order.landmark?.trim()
    ? `\n🧭 Landmark: ${order.landmark.trim()}`
    : '';

  const locationLine =
    order.fulfillment === 0
      ? '🏪 Store Pickup'
      : `📍 Drop-off: ${order.deliveryAddress || 'Address on record'}${landmarkSuffix}`;

  return `⚠️ YUMI'S LECHON - FINAL DELIVERY CONFIRMATION

Hi po ${order.customerName}!
Pa-double check lang po namin ang detalye ng inyong lechon bukas:

📅 Petsa at Oras: ${formatDateTime(order.targetDeliveryTime)}
${locationLine}
🐷 Order: ${itemsList}
💵 Balance to Collect: ₱${order.balanceDue.toLocaleString()}

Paki-reply po ng "CONFIRMED" kung tama po ang lahat para masalang po namin ng tama. Salamat po!`;
};

export const generateDispatchNotification = (
  order: TemplateOrderData,
  rider?: RiderInfo
): string => {
  const landmarkSuffix = order.landmark?.trim()
    ? `\n🧭 Landmark: ${order.landmark.trim()}`
    : '';

  if (order.fulfillment === 0) {
    return `🐷 YUMI'S LECHON - READY FOR PICKUP!

Magandang araw po, ${order.customerName}!
Luto at naka-package na po ang inyong lechon para sa inyong pickup sa aming tindahan.

💵 EKSAMPTONG BALANCE NA BABAYARAN SA COUNTER: ₱${order.balanceDue.toLocaleString()}

Maraming salamat po!`;
  }

  if (order.fulfillment === 2) {
    return `📦 YUMI'S LECHON - LALAMOVE HANDOVER DISPATCHED

Magandang araw po, ${order.customerName}!
Na-turnover na po sa Lalamove courier ang inyong bagong lutong lechon!

📍 Drop-off Destination: ${order.deliveryAddress || 'Address on record'}${landmarkSuffix}
💵 BALANCE NA IAABOT/SESEND SA TINDAHAN: ₱${order.balanceDue.toLocaleString()}

(Ihiwalay po ang bayad sa delivery fare ng Lalamove app). Maraming salamat po!`;
  }

  const riderDetails = rider?.name
    ? `🛵 Assigned Rider: ${rider.name}\n📞 Rider Contact: ${rider.phone || 'On file'}`
    : '🛵 Assigned Rider: Out for delivery via freelance courier';

  return `🛵 YUMI'S LECHON - ON THE WAY NA PO!

Magandang araw po, ${order.customerName}!
Ang inyong mainit at bagong lutong lechon ay papunta na po sa inyong lokasyon!

${riderDetails}
📍 Delivery Destination: ${order.deliveryAddress || 'Address on record'}${landmarkSuffix}
💵 EKSAMPTONG HALAGA NA IAABOT SA RIDER: ₱${order.balanceDue.toLocaleString()}

(Pakihanda po ang eksaktong halaga para mabilis po ang turnover. Enjoy your lechon!)`;
};


export function generateCustomerFollowUp(order: {
  id: number;
  orderReference?: string;
  customerName: string;
  targetDeliveryTime: string;
  itemsSummary: string;
  grandTotal?: number;
  totalAmount?: number;
  balanceDue?: number;
  attentionFlags: readonly string[];
}, schedule: string): string {
  const flags = order.attentionFlags;
  if (flags.length === 1 && flags[0] === 'No DP') {
    return generateDownpaymentReminder({
      customerName: order.customerName,
      targetDeliveryTime: order.targetDeliveryTime,
      itemsSummary: order.itemsSummary,
      grandTotal: order.grandTotal ?? order.totalAmount ?? 0,
      balanceDue: order.balanceDue ?? order.grandTotal ?? 0,
    });
  }
  const tasks = [];
  if (flags.includes('Time TBD')) tasks.push('confirm your preferred time');
  if (flags.includes('No Location')) tasks.push('share your delivery address');
  if (flags.includes('Incomplete Draft')) tasks.push('confirm the remaining order details');
  if (flags.includes('No DP')) tasks.push('send your downpayment to confirm the reservation');
  return `Hi ${order.customerName}! We're following up on order #${order.orderReference || order.id} for ${schedule} (${order.itemsSummary || 'your reservation'}). Could you please ${tasks.join(', and ')}? Thank you!`;
}

export interface DownpaymentReminderData {
  customerName: string;
  targetDeliveryTime: string | Date;
  itemsSummary?: string;
  grandTotal: number;
  balanceDue: number;
}

export const generateDownpaymentReminder = (order: DownpaymentReminderData): string => {
  const formattedDate = new Date(order.targetDeliveryTime).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });

  return `🐷 YUMI'S LECHON - RESERVATION DEPOSIT FOLLOW-UP

Magandang araw po, ${order.customerName}! 
Follow-up lang po kami sa inyong lechon reservation para ma-lock na po namin ang inyong slot sa kusina:

📅 Target Date & Time: ${formattedDate}
🐷 Reserved Order: ${order.itemsSummary || "Lechon Reservation"}
💰 Total Amount: ₱${order.grandTotal.toLocaleString()}

Para po ma-commit at ma-reserve na ang inyong lechon sa freezer, maaari na po kayong mag-send ng downpayment via GCash o Bank Transfer. Paki-send lang po ang screenshot ng resibo rito kapag nakapag-transfer na po.

Maraming salamat po sa pagtitiwala sa Yumi's Lechon!`;
};

export interface DefrostRosterItem {
  customerName: string;
  isDraft?: boolean;
  quantity?: number;
  categoryName?: string;
  weightCategory?: string;
  weightRange?: string;
  customWeightDisplay?: string | null;
  minimumWeightKg?: number;
  maximumWeightKg?: number;
}

const WHOLE_LECHON_WEIGHT_MAP: Record<string, string> = {
  xxs: '13-15',
  xs: '16-19',
  s: '20-21',
  small: '20-21',
  m: '22-24',
  medium: '22-24',
  l: '25-27',
  large: '25-27',
  xl: '28-30',
  xxl: '32-35',
  jumbo: '37-40',
  's. jumbo': '41-45',
  'super jumbo': '41-45',
};

const formatCleanNum = (num: number): string => {
  return Number(num.toFixed(2)).toString();
};

const extractWholeWeightRange = (item: DefrostRosterItem): string => {
  const min = Number(item.minimumWeightKg) || 0;
  const max = Number(item.maximumWeightKg) || 0;
  if (min > 0 && max > 0) {
    return min === max
      ? formatCleanNum(min)
      : `${formatCleanNum(min)}-${formatCleanNum(max)}`;
  }

  const rawSource = [
    item.weightRange,
    item.weightCategory,
    item.categoryName,
  ]
    .filter(Boolean)
    .join(' ');

  const rangeMatch = rawSource.match(
    /(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)/
  );
  if (rangeMatch) {
    const a = formatCleanNum(parseFloat(rangeMatch[1]));
    const b = formatCleanNum(parseFloat(rangeMatch[2]));
    return `${a}-${b}`;
  }

  const cleanKey = (item.categoryName || item.weightCategory || '')
    .trim()
    .toLowerCase();
  if (WHOLE_LECHON_WEIGHT_MAP[cleanKey]) {
    return WHOLE_LECHON_WEIGHT_MAP[cleanKey];
  }

  return (
    (item.weightRange || item.weightCategory || item.categoryName || 'Lechon')
      .replace(/\s*kg\b/gi, '')
      .replace(/\.0+\b/g, '')
      .replace(/–/g, '-')
      .trim() || 'Lechon'
  );
};

const extractBellySizeLabel = (item: DefrostRosterItem): string => {
  const custom = item.customWeightDisplay?.trim();
  if (custom) return /^\d+(?:\.\d+)?$/.test(custom) ? `${custom}kg` : custom;

  const rawSource = [
    item.categoryName,
    item.weightCategory,
    item.weightRange,
  ]
    .filter(Boolean)
    .join(' ');

  const kgMatch = rawSource.match(/(\d+(?:\.\d+)?)\s*kg/i);
  if (kgMatch) {
    return `${formatCleanNum(parseFloat(kgMatch[1]))}kg`;
  }

  const min = Number(item.minimumWeightKg) || 0;
  if (min > 0) {
    return `${formatCleanNum(min)}kg`;
  }

  const stripped = (item.categoryName || item.weightCategory || 'Belly')
    .replace(/\blechon\b/gi, '')
    .replace(/\bbelly\b/gi, '')
    .replace(/[()]/g, '')
    .replace(/\.0+\b/g, '')
    .trim();

  if (stripped && /^\d+(\.\d+)?$/.test(stripped)) {
    return `${formatCleanNum(parseFloat(stripped))}kg`;
  }

  return stripped || 'Belly';
};

export const generateDefrostRosterMessage = (
  rosterItems: DefrostRosterItem[],
  targetDate?: Date | string
): string => {
  const resolvedDate = targetDate
    ? new Date(targetDate)
    : new Date(Date.now() + 86400000);
  const validDate = isNaN(resolvedDate.getTime())
    ? new Date(Date.now() + 86400000)
    : resolvedDate;

  const dateLabel = validDate.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "Asia/Manila",
  });

  const wholeLechonLines: string[] = [];
  const bellyLines: string[] = [];

  const nonCarcassPattern = /\b(?:sarsa|sauce|dinuguan|pancit|pansit|palabok|spaghetti|puto|coke)\b/i;

  for (const item of rosterItems || []) {
    const categoryLabel = [item.categoryName, item.weightCategory, item.weightRange]
      .filter(Boolean)
      .join(" ");
    if (
      (item.minimumWeightKg !== undefined && item.minimumWeightKg <= 0) ||
      nonCarcassPattern.test(categoryLabel)
    ) {
      continue;
    }
    const qty = Math.max(1, Number(item.quantity) || 1);
    const nameLabel = (
      item.categoryName ||
      item.weightCategory ||
      item.weightRange ||
      ""
    ).toLowerCase();
    const isBelly = nameLabel.includes("belly");
    const customer = (item.customerName || "Customer").trim() + (item.isDraft ? " (Draft)" : "");

    if (isBelly) {
      const sizeLabel = extractBellySizeLabel(item);
      for (let i = 0; i < qty; i++) {
        bellyLines.push(`${sizeLabel} - ${customer}`);
      }
    } else {
      if (item.customWeightDisplay) {
        for (let i = 0; i < qty; i++) {
          wholeLechonLines.push(
            `${item.customWeightDisplay}kg (${item.categoryName || item.weightCategory || "Lechon"}) - ${customer}`
          );
        }
        continue;
      }
      const weightRange = extractWholeWeightRange(item);
      for (let i = 0; i < qty; i++) {
        wholeLechonLines.push(`${weightRange} - ${customer}`);
      }
    }
  }

  const sections: string[] = [`Ito po mga ilalabas para bukas, ${dateLabel}`];

  sections.push(
    ["Whole Lechon (Total: " + wholeLechonLines.length + ")", ...wholeLechonLines].join("\n"),
    ["Belly (Total: " + bellyLines.length + ")", ...bellyLines].join("\n"),
  );
  return sections.join("\n\n");
};
