/** Fake suppliers and items per organization. All names and contacts are invented. */

export interface SupplierSeed {
  name: string;
  contactName: string;
  city: string;
  categories: string[];
  products: string[];
  paymentTerm: string;
  rating: number;
  onTime: number;
  deliveryDays: number;
  /** Multiplier applied to catalog prices in generated quotations. */
  priceFactor: number;
}

export interface ItemSeed {
  name: string;
  category: string;
  unit: string;
  unitPrice: number;
}

export interface OrgCatalog {
  suppliers: SupplierSeed[];
  items: ItemSeed[];
  titles: { title: string; category: string; department: string }[];
}

export const CATALOG: Record<string, OrgCatalog> = {
  "acme-steel": {
    suppliers: [
      { name: "Bharat Bearings Pvt Ltd", contactName: "R. Kulkarni", city: "Pune", categories: ["Bearings", "Lubricants"], products: ["Ball bearings", "Pillow blocks", "Grease"], paymentTerm: "Net 45", rating: 4.5, onTime: 0.96, deliveryDays: 7, priceFactor: 1.0 },
      { name: "Shree Ganesh Industrial Supplies", contactName: "M. Patel", city: "Rajkot", categories: ["Bearings", "Fasteners"], products: ["Ball bearings", "Pillow blocks", "Bolts"], paymentTerm: "30% advance", rating: 3.2, onTime: 0.78, deliveryDays: 21, priceFactor: 0.86 },
      { name: "Apex Precision Components LLP", contactName: "S. Malhotra", city: "Faridabad", categories: ["Bearings", "Machined parts"], products: ["Premium bearings", "Shafts", "Bushes"], paymentTerm: "Net 30", rating: 3.9, onTime: 0.88, deliveryDays: 10, priceFactor: 1.22 },
      { name: "Tata Steel Distributors (sample)", contactName: "A. Banerjee", city: "Jamshedpur", categories: ["Steel"], products: ["HR coils", "MS plates", "Angles"], paymentTerm: "Net 45", rating: 4.6, onTime: 0.95, deliveryDays: 14, priceFactor: 1.04 },
      { name: "Konkan Metals", contactName: "P. Sawant", city: "Ratnagiri", categories: ["Steel"], products: ["MS plates", "Channels"], paymentTerm: "Net 30", rating: 3.8, onTime: 0.85, deliveryDays: 18, priceFactor: 0.95 },
      { name: "Vulcan Safety Gear", contactName: "J. Fernandes", city: "Mumbai", categories: ["Safety"], products: ["Helmets", "Gloves", "Safety shoes"], paymentTerm: "Net 30", rating: 4.2, onTime: 0.93, deliveryDays: 5, priceFactor: 1.0 },
      { name: "SureGrip Fasteners", contactName: "K. Reddy", city: "Hyderabad", categories: ["Fasteners"], products: ["Hex bolts", "Nuts", "Washers"], paymentTerm: "Net 45", rating: 4.0, onTime: 0.9, deliveryDays: 6, priceFactor: 0.97 },
      { name: "PowerLine Electricals", contactName: "N. Iyer", city: "Bengaluru", categories: ["Electrical"], products: ["Cables", "Contactors", "MCBs"], paymentTerm: "Net 30", rating: 4.1, onTime: 0.91, deliveryDays: 8, priceFactor: 1.02 },
      { name: "Lubritech India", contactName: "D. Shah", city: "Vadodara", categories: ["Lubricants"], products: ["Hydraulic oil", "Grease"], paymentTerm: "Net 45", rating: 4.3, onTime: 0.94, deliveryDays: 4, priceFactor: 0.99 },
      { name: "Northstar IT Solutions", contactName: "V. Chawla", city: "Gurugram", categories: ["IT"], products: ["Laptops", "Monitors", "Switches"], paymentTerm: "Net 30", rating: 3.7, onTime: 0.86, deliveryDays: 9, priceFactor: 1.05 },
    ],
    items: [
      { name: "Deep groove ball bearing 6205-2RS", category: "Bearings", unit: "pcs", unitPrice: 920 },
      { name: "Pillow block housing UCP205", category: "Bearings", unit: "pcs", unitPrice: 1450 },
      { name: "Lithium grease EP2, 1 kg", category: "Lubricants", unit: "tins", unitPrice: 380 },
      { name: "Hydraulic oil ISO VG 68, 20 L", category: "Lubricants", unit: "drums", unitPrice: 4200 },
      { name: "MS plate 10 mm, IS 2062", category: "Steel", unit: "tonnes", unitPrice: 58000 },
      { name: "ISMC 100 channel", category: "Steel", unit: "tonnes", unitPrice: 61000 },
      { name: "Safety helmet, ISI marked", category: "Safety", unit: "pcs", unitPrice: 320 },
      { name: "Safety shoes, steel toe", category: "Safety", unit: "pairs", unitPrice: 1650 },
      { name: "Hex bolt M16 x 60, grade 8.8", category: "Fasteners", unit: "pcs", unitPrice: 28 },
      { name: "Power cable 4C x 16 sq mm", category: "Electrical", unit: "m", unitPrice: 410 },
      { name: "Contactor 32 A, 3 pole", category: "Electrical", unit: "pcs", unitPrice: 2900 },
      { name: "Laptop, 16 GB RAM, 512 GB SSD", category: "IT", unit: "pcs", unitPrice: 62000 },
    ],
    titles: [
      { title: "Bearings for rolling mill stand", category: "Bearings", department: "Maintenance" },
      { title: "Quarterly lubricant stock", category: "Lubricants", department: "Maintenance" },
      { title: "MS plates for conveyor guards", category: "Steel", department: "Production" },
      { title: "Steel channels for new shed", category: "Steel", department: "Production" },
      { title: "Safety gear for new shift", category: "Safety", department: "Production" },
      { title: "Fasteners for furnace overhaul", category: "Fasteners", department: "Maintenance" },
      { title: "Electrical spares for MCC panel", category: "Electrical", department: "Maintenance" },
      { title: "Laptops for planning team", category: "IT", department: "IT" },
    ],
  },
  "nimbus-motors": {
    suppliers: [
      { name: "Alpha Fluid Systems Pvt Ltd", contactName: "G. Raman", city: "Chennai", categories: ["Pumps"], products: ["Coolant pumps", "Seal kits"], paymentTerm: "Net 30", rating: 4.4, onTime: 0.94, deliveryDays: 12, priceFactor: 1.0 },
      { name: "Veltron Pumps & Motors", contactName: "S. Prakash", city: "Coimbatore", categories: ["Pumps", "Motors"], products: ["Coolant pumps", "Seal kits", "Induction motors"], paymentTerm: "50% advance", rating: 3.6, onTime: 0.82, deliveryDays: 25, priceFactor: 0.93 },
      { name: "Precision Tooling Co.", contactName: "H. Joshi", city: "Pune", categories: ["Tooling"], products: ["Carbide inserts", "End mills", "Drills"], paymentTerm: "Net 30", rating: 4.5, onTime: 0.95, deliveryDays: 6, priceFactor: 1.0 },
      { name: "CutMaster Tools", contactName: "R. Arora", city: "Ludhiana", categories: ["Tooling"], products: ["Carbide inserts", "Taps"], paymentTerm: "Net 30", rating: 3.9, onTime: 0.87, deliveryDays: 9, priceFactor: 0.9 },
      { name: "AutoPaint Chemicals", contactName: "L. D'Souza", city: "Mumbai", categories: ["Paint"], products: ["Primer", "Topcoat", "Thinner"], paymentTerm: "Net 45", rating: 4.0, onTime: 0.9, deliveryDays: 7, priceFactor: 1.03 },
      { name: "Sentinel Gauges", contactName: "B. Nair", city: "Kochi", categories: ["Quality"], products: ["Vernier calipers", "Micrometers", "Gauge blocks"], paymentTerm: "Net 30", rating: 4.3, onTime: 0.92, deliveryDays: 8, priceFactor: 1.0 },
      { name: "Rapid Packaging Solutions", contactName: "C. Gupta", city: "Delhi", categories: ["Packaging"], products: ["Corrugated boxes", "Stretch film"], paymentTerm: "Net 30", rating: 3.5, onTime: 0.8, deliveryDays: 4, priceFactor: 0.95 },
      { name: "Volt Motors India", contactName: "T. Menon", city: "Bengaluru", categories: ["Motors"], products: ["Induction motors", "Gear motors"], paymentTerm: "Net 45", rating: 4.2, onTime: 0.91, deliveryDays: 15, priceFactor: 1.06 },
      { name: "CleanAir Filters", contactName: "F. Khan", city: "Ahmedabad", categories: ["Filters"], products: ["Air filters", "Oil mist filters"], paymentTerm: "Net 30", rating: 3.8, onTime: 0.89, deliveryDays: 5, priceFactor: 1.0 },
      { name: "OfficeHub Supplies", contactName: "E. Thomas", city: "Chennai", categories: ["Office"], products: ["Stationery", "Printer toner"], paymentTerm: "Net 15", rating: 3.4, onTime: 0.84, deliveryDays: 3, priceFactor: 1.0 },
    ],
    items: [
      { name: "Coolant circulation pump, 2 HP", category: "Pumps", unit: "pcs", unitPrice: 18500 },
      { name: "Mechanical seal kit", category: "Pumps", unit: "pcs", unitPrice: 1250 },
      { name: "Carbide insert CNMG 120408", category: "Tooling", unit: "pcs", unitPrice: 420 },
      { name: "Solid carbide end mill 10 mm", category: "Tooling", unit: "pcs", unitPrice: 2100 },
      { name: "Epoxy primer, 20 L", category: "Paint", unit: "cans", unitPrice: 9800 },
      { name: "Digital vernier caliper 200 mm", category: "Quality", unit: "pcs", unitPrice: 3400 },
      { name: "Corrugated box 5-ply", category: "Packaging", unit: "pcs", unitPrice: 85 },
      { name: "Induction motor 5 HP, IE3", category: "Motors", unit: "pcs", unitPrice: 24500 },
      { name: "Oil mist filter element", category: "Filters", unit: "pcs", unitPrice: 2600 },
      { name: "Printer toner cartridge", category: "Office", unit: "pcs", unitPrice: 3900 },
    ],
    titles: [
      { title: "Cutting tools for CNC cell 3", category: "Tooling", department: "Assembly" },
      { title: "Primer for chassis paint shop", category: "Paint", department: "Assembly" },
      { title: "Gauges for incoming inspection", category: "Quality", department: "Quality" },
      { title: "Packaging for spare parts dispatch", category: "Packaging", department: "Admin" },
      { title: "Replacement motors for conveyor", category: "Motors", department: "Assembly" },
      { title: "Filter elements for machining area", category: "Filters", department: "Assembly" },
      { title: "Office consumables", category: "Office", department: "Admin" },
    ],
  },
  "orchid-pharma": {
    suppliers: [
      { name: "LabCore Scientific", contactName: "Dr. P. Rao", city: "Hyderabad", categories: ["Lab equipment"], products: ["pH meters", "Balances", "Pipettes"], paymentTerm: "Net 60", rating: 4.6, onTime: 0.95, deliveryDays: 10, priceFactor: 1.0 },
      { name: "PureChem Reagents", contactName: "A. Kapoor", city: "Vadodara", categories: ["Reagents"], products: ["HPLC solvents", "Buffers"], paymentTerm: "Net 60", rating: 4.4, onTime: 0.93, deliveryDays: 7, priceFactor: 1.0 },
      { name: "Sigma Analytical (sample)", contactName: "R. Singh", city: "Bengaluru", categories: ["Reagents", "Lab equipment"], products: ["HPLC solvents", "Columns"], paymentTerm: "Net 45", rating: 4.1, onTime: 0.9, deliveryDays: 12, priceFactor: 1.08 },
      { name: "BlisterPak Industries", contactName: "M. Desai", city: "Daman", categories: ["Packaging"], products: ["Blister foil", "PVC film", "Cartons"], paymentTerm: "Net 60", rating: 4.0, onTime: 0.88, deliveryDays: 14, priceFactor: 1.0 },
      { name: "CleanRoom Essentials", contactName: "S. Pillai", city: "Pune", categories: ["Cleanroom"], products: ["Coveralls", "Gloves", "Wipes"], paymentTerm: "Net 45", rating: 4.3, onTime: 0.92, deliveryDays: 6, priceFactor: 1.0 },
      { name: "SterileTech Gloves", contactName: "V. Rao", city: "Chennai", categories: ["Cleanroom"], products: ["Nitrile gloves", "Sterile gloves"], paymentTerm: "Net 30", rating: 3.6, onTime: 0.83, deliveryDays: 9, priceFactor: 0.9 },
      { name: "HVAC Care Services", contactName: "Y. Sharma", city: "Hyderabad", categories: ["Facilities"], products: ["HEPA filters", "AHU servicing"], paymentTerm: "Net 60", rating: 4.2, onTime: 0.9, deliveryDays: 5, priceFactor: 1.0 },
      { name: "ColdChain Logistics", contactName: "K. Bose", city: "Kolkata", categories: ["Logistics"], products: ["Cold boxes", "Data loggers"], paymentTerm: "Net 30", rating: 3.9, onTime: 0.87, deliveryDays: 8, priceFactor: 1.02 },
      { name: "Insight Lab Glassware", contactName: "N. Jain", city: "Ambala", categories: ["Lab equipment"], products: ["Volumetric flasks", "Beakers"], paymentTerm: "Net 45", rating: 3.8, onTime: 0.86, deliveryDays: 11, priceFactor: 0.88 },
      { name: "Precise Calibration Labs", contactName: "T. George", city: "Kochi", categories: ["Calibration"], products: ["Instrument calibration"], paymentTerm: "Net 60", rating: 4.5, onTime: 0.96, deliveryDays: 4, priceFactor: 1.0 },
    ],
    items: [
      { name: "Benchtop pH meter", category: "Lab equipment", unit: "pcs", unitPrice: 38000 },
      { name: "Analytical balance 0.1 mg", category: "Lab equipment", unit: "pcs", unitPrice: 185000 },
      { name: "HPLC grade acetonitrile, 4 L", category: "Reagents", unit: "bottles", unitPrice: 7600 },
      { name: "Phosphate buffer, 1 L", category: "Reagents", unit: "bottles", unitPrice: 1450 },
      { name: "Alu-alu blister foil", category: "Packaging", unit: "kg", unitPrice: 920 },
      { name: "Cleanroom coverall, sterile", category: "Cleanroom", unit: "pcs", unitPrice: 690 },
      { name: "Nitrile gloves, box of 100", category: "Cleanroom", unit: "boxes", unitPrice: 540 },
      { name: "HEPA filter H14, 610 x 610", category: "Facilities", unit: "pcs", unitPrice: 21500 },
      { name: "Temperature data logger", category: "Logistics", unit: "pcs", unitPrice: 4800 },
      { name: "Volumetric flask 100 mL, class A", category: "Lab equipment", unit: "pcs", unitPrice: 640 },
    ],
    titles: [
      { title: "pH meters for QC lab", category: "Lab equipment", department: "R&D" },
      { title: "HPLC solvents restock", category: "Reagents", department: "R&D" },
      { title: "Blister foil for line 2", category: "Packaging", department: "Packaging" },
      { title: "Cleanroom garments for Q1", category: "Cleanroom", department: "Packaging" },
      { title: "HEPA filter replacement", category: "Facilities", department: "Facilities" },
      { title: "Data loggers for cold chain", category: "Logistics", department: "Facilities" },
    ],
  },
};

/** The two demo requests whose quotations are real documents in seed-data/quotations. */
export const DEMO_REQUESTS = [
  {
    org: "acme-steel",
    title: "Bearings and housings for Line 2",
    department: "Maintenance",
    priority: "HIGH" as const,
    budget: 90000,
    items: [
      { name: "Deep groove ball bearing 6205-2RS", quantity: 40, unit: "pcs", price: 950 },
      { name: "Pillow block housing UCP205", quantity: 20, unit: "pcs", price: 1500 },
      { name: "Lithium grease EP2, 1 kg", quantity: 10, unit: "tins", price: 400 },
    ],
    documents: [
      { file: "acme-bharat-bearings.md", supplier: "Bharat Bearings Pvt Ltd" },
      { file: "acme-shree-ganesh-industrial.md", supplier: "Shree Ganesh Industrial Supplies" },
      { file: "acme-apex-precision.md", supplier: "Apex Precision Components LLP" },
    ],
  },
  {
    org: "nimbus-motors",
    title: "Coolant pumps for CNC cell",
    department: "Assembly",
    priority: "MEDIUM" as const,
    budget: 100000,
    items: [
      { name: "Coolant circulation pump, 2 HP", quantity: 4, unit: "pcs", price: 19000 },
      { name: "Mechanical seal kit", quantity: 8, unit: "pcs", price: 1300 },
    ],
    documents: [
      { file: "nimbus-coolant-pump-alpha.md", supplier: "Alpha Fluid Systems Pvt Ltd" },
      { file: "nimbus-coolant-pump-veltron.md", supplier: "Veltron Pumps & Motors" },
    ],
  },
];
