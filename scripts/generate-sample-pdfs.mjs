import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { jsPDF } from "jspdf";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const repositoryRoot = resolve(scriptDirectory, "..");
const samplesDirectory = join(repositoryRoot, "samples");
const fontData = readFileSync(join(scriptDirectory, "assets", "DejaVuSans.ttf")).toString("base64");
mkdirSync(samplesDirectory, { recursive: true });

const PAGE_WIDTH = 210;
const PAGE_HEIGHT = 297;
const NAVY = [26, 45, 73];
const BLUE = [38, 92, 138];
const PALE_BLUE = [239, 245, 250];
const TEXT = [41, 52, 66];
const MUTED = [94, 109, 125];
const BORDER = [205, 215, 224];
const RED = [161, 48, 55];
const GOLD = [237, 185, 67];

function createDocument(title, subtitle, reference) {
  const pdf = new jsPDF({ format: "a4", unit: "mm", compress: true });
  pdf.addFileToVFS("DejaVuSans.ttf", fontData);
  pdf.addFont("DejaVuSans.ttf", "DejaVuSans", "normal");
  pdf.setFont("DejaVuSans", "normal");
  pdf.setProperties({
    title: `${title} - Synthetic Sample`,
    subject: `Synthetic medical reimbursement dispute document ${reference}`,
    author: "JusticeOS Synthetic Samples",
    creator: "scripts/generate-sample-pdfs.mjs",
  });

  pdf.setFillColor(...NAVY);
  pdf.rect(0, 0, PAGE_WIDTH, 40, "F");
  pdf.setTextColor(...GOLD);
  pdf.setFontSize(8);
  pdf.text("SYNTHETIC SAMPLE  |  NOT A REAL CLAIM OR OFFICIAL RECORD", 17, 11);
  pdf.setTextColor(255, 255, 255);
  pdf.setFontSize(18);
  pdf.text(title, 17, 23);
  pdf.setTextColor(221, 231, 240);
  pdf.setFontSize(9);
  pdf.text(subtitle, 17, 32);
  pdf.setTextColor(...TEXT);
  pdf.setFontSize(9);

  pdf.setDrawColor(...BORDER);
  pdf.line(16, 282, 194, 282);
  pdf.setTextColor(...MUTED);
  pdf.setFontSize(7.5);
  pdf.text(`JusticeOS training packet  |  ${reference}  |  SYNTHETIC`, 17, 288);
  pdf.text("All names, facilities, identifiers, and events are fictional.", 17, 293);
  pdf.setTextColor(...TEXT);
  pdf.setFontSize(9);
  return pdf;
}

function sectionTitle(pdf, title, x, y) {
  pdf.setTextColor(...BLUE);
  pdf.setFontSize(10);
  pdf.text(title.toUpperCase(), x, y);
  pdf.setTextColor(...TEXT);
  pdf.setFontSize(9);
}

function labelValue(pdf, label, value, x, y, width = 82) {
  pdf.setTextColor(...MUTED);
  pdf.setFontSize(7.5);
  pdf.text(label.toUpperCase(), x, y);
  pdf.setTextColor(...TEXT);
  pdf.setFontSize(9);
  pdf.text(value, x, y + 5, { maxWidth: width });
}

function roundedCard(pdf, x, y, width, height, fill = PALE_BLUE) {
  pdf.setFillColor(...fill);
  pdf.setDrawColor(...BORDER);
  pdf.roundedRect(x, y, width, height, 2, 2, "FD");
}

function save(pdf, filename) {
  pdf.save(join(samplesDirectory, filename));
  console.log(`Generated samples/${filename}`);
}

function invoiceAndReceipt() {
  const pdf = createDocument(
    "HOSPITAL INVOICE & PAYMENT RECEIPT",
    "Itemized inpatient charges and proof of full payment",
    "JOS-SAMPLE-2026-001",
  );

  pdf.setFontSize(11);
  pdf.text("Northstar Multispecialty Hospital", 17, 50);
  pdf.setFontSize(8.5);
  pdf.setTextColor(...MUTED);
  pdf.text("24 Meridian Road, Pune, Maharashtra 411045  |  GSTIN: 27SYNTHETIC0A1Z0", 17, 56);
  pdf.text("Provider registration: HSP-SAMPLE-2048  |  Billing desk: +91 20 5550 0140", 17, 61);
  pdf.setTextColor(...TEXT);
  pdf.setFontSize(9);

  roundedCard(pdf, 16, 68, 178, 34);
  labelValue(pdf, "Invoice number", "INV-2026-4092", 21, 75, 65);
  labelValue(pdf, "Invoice date", "20 September 2026", 89, 75, 55);
  labelValue(pdf, "Patient", "Ananya Sample (synthetic)", 21, 91, 65);
  labelValue(pdf, "Admission", "01-15 September 2026", 89, 91, 65);
  labelValue(pdf, "Claim reference", "JOS-SAMPLE-2026-001", 151, 75, 38);

  sectionTitle(pdf, "Itemized hospital charges", 17, 111);
  pdf.setFillColor(...NAVY);
  pdf.roundedRect(16, 116, 178, 9, 1.5, 1.5, "F");
  pdf.setTextColor(255, 255, 255);
  pdf.setFontSize(7.5);
  pdf.text("DESCRIPTION", 21, 122);
  pdf.text("QTY / PERIOD", 139, 122, { align: "right" });
  pdf.text("AMOUNT (INR)", 189, 122, { align: "right" });

  const items = [
    ["Inpatient room and nursing", "14 days", 84000],
    ["Critical care bed charges", "2 days", 36000],
    ["Surgeon and specialist professional fees", "As billed", 110000],
    ["Diagnostic imaging and laboratory services", "As billed", 42500],
    ["Medicines and pharmacy", "As billed", 31750],
    ["Consumables and surgical supplies", "As billed", 28250],
    ["Rehabilitation and follow-up services", "As billed", 17500],
  ];
  pdf.setTextColor(...TEXT);
  pdf.setFontSize(8.5);
  let y = 133;
  for (const [description, quantity, amount] of items) {
    pdf.setDrawColor(...BORDER);
    pdf.line(17, y + 2, 193, y + 2);
    pdf.text(description, 21, y - 2, { maxWidth: 108 });
    pdf.setTextColor(...MUTED);
    pdf.text(quantity, 139, y - 2, { align: "right" });
    pdf.setTextColor(...TEXT);
    pdf.text(`₹${amount.toLocaleString("en-IN")}.00`, 189, y - 2, { align: "right" });
    y += 8;
  }

  roundedCard(pdf, 106, 187, 88, 18, [247, 249, 251]);
  pdf.setFontSize(8.5);
  pdf.text("Invoice total", 112, 194);
  pdf.setTextColor(...NAVY);
  pdf.setFontSize(12);
  pdf.text("₹3,50,000.00", 188, 199, { align: "right" });

  roundedCard(pdf, 16, 213, 178, 57, [250, 247, 240]);
  sectionTitle(pdf, "Paid receipt", 22, 222);
  pdf.setTextColor(...TEXT);
  pdf.setFontSize(8.5);
  pdf.text("Receipt reference: INV-2026-4092", 22, 231);
  pdf.text("Received from: Ananya Sample (synthetic)", 22, 238);
  pdf.text("Amount received: ₹3,50,000.00  |  Amount in words: Rupees Three Lakh Fifty Thousand Only", 22, 245, { maxWidth: 118 });
  pdf.text("Payment mode: Bank transfer  |  Value date: 26 September 2026", 22, 256, { maxWidth: 118 });
  pdf.setTextColor(...BLUE);
  pdf.text("PAID IN FULL", 22, 264);

  pdf.setDrawColor(...RED);
  pdf.setTextColor(...RED);
  pdf.setLineWidth(0.8);
  pdf.roundedRect(151, 226, 35, 31, 1.5, 1.5, "S");
  pdf.setFontSize(8);
  pdf.text("RECEIVED", 168.5, 237, { align: "center" });
  pdf.setFontSize(7);
  pdf.text("ACCOUNTS", 168.5, 245, { align: "center" });
  pdf.text("SAMPLE SEAL", 168.5, 251, { align: "center" });

  save(pdf, "01_hospital_invoice_and_receipt.pdf");
}

function acknowledgement() {
  const pdf = createDocument(
    "SUBMISSION ACKNOWLEDGEMENT",
    "Medical reimbursement claim - receiving office copy",
    "JOS-SAMPLE-2026-001",
  );

  pdf.setFontSize(11);
  pdf.text("North District Public Employee Medical Claims Cell", 17, 54);
  pdf.setFontSize(8.5);
  pdf.setTextColor(...MUTED);
  pdf.text("Claims Receiving Office  |  Civic Centre, Pune 411001", 17, 61);
  pdf.setTextColor(...TEXT);

  roundedCard(pdf, 16, 72, 178, 54);
  labelValue(pdf, "Acknowledgement no.", "ACK-MR-2026-11874", 22, 81, 69);
  labelValue(pdf, "Received on", "28 September 2026, 11:42 AM", 102, 81, 82);
  labelValue(pdf, "Claim reference", "JOS-SAMPLE-2026-001", 22, 101, 69);
  labelValue(pdf, "Submitted by", "Ananya Sample (synthetic)", 102, 101, 80);

  sectionTitle(pdf, "Documents received", 17, 143);
  pdf.setFontSize(9.5);
  pdf.text("Encl: Original Hospital Invoice #INV-2026-4092 & Payment Receipt", 22, 157, { maxWidth: 158 });
  pdf.setDrawColor(...BORDER);
  pdf.line(22, 164, 188, 164);
  pdf.setFontSize(8.5);
  pdf.text("Also received: Claim form, discharge summary, essentiality certificate,", 22, 174, { maxWidth: 160 });
  pdf.text("prescriptions, investigation reports, and identity / service records.", 22, 181, { maxWidth: 160 });

  roundedCard(pdf, 16, 200, 178, 41);
  sectionTitle(pdf, "Receiving note", 22, 210);
  pdf.setTextColor(...TEXT);
  pdf.setFontSize(8.5);
  pdf.text("The above enclosures were listed and accepted at the receiving counter.", 22, 220, { maxWidth: 160 });
  pdf.text("This acknowledgement confirms receipt only; it does not certify claim eligibility.", 22, 228, { maxWidth: 160 });

  pdf.setDrawColor(...RED);
  pdf.setTextColor(...RED);
  pdf.setLineWidth(1);
  pdf.roundedRect(117, 245, 68, 27, 2, 2, "S");
  pdf.setFontSize(10);
  pdf.text("RECEIVED", 151, 256, { align: "center" });
  pdf.setFontSize(7.5);
  pdf.text("CLAIMS DESK  |  28 SEP 2026", 151, 265, { align: "center" });
  pdf.setTextColor(...MUTED);
  pdf.text("Authorized receiving stamp (synthetic sample)", 22, 262);

  save(pdf, "02_submission_acknowledgement.pdf");
}

function rejectionNotice({ round, date, title, reference, grounds, priorReference }) {
  const pdf = createDocument(title, `Medical reimbursement claim - rejection review ${round}`, "JOS-SAMPLE-2026-001");
  pdf.setFontSize(10.5);
  pdf.text("North District Public Employee Medical Claims Cell", 17, 52);
  pdf.setFontSize(8.5);
  pdf.setTextColor(...MUTED);
  pdf.text("Adjudication and Reimbursement Review Unit  |  Pune", 17, 59);
  pdf.setTextColor(...TEXT);

  roundedCard(pdf, 16, 69, 178, 39);
  labelValue(pdf, "Notice reference", reference, 22, 78, 72);
  labelValue(pdf, "Notice date", date, 105, 78, 72);
  labelValue(pdf, "Claim reference", "JOS-SAMPLE-2026-001", 22, 95, 72);
  labelValue(pdf, "Claimant", "Ananya Sample (synthetic)", 105, 95, 76);

  pdf.setFontSize(9);
  pdf.text("Dear Claimant,", 17, 120);
  pdf.text(round === 1
    ? "The reimbursement claim has been reviewed. The following deficiencies require attention:"
    : `The claim has been reviewed again following your response to ${priorReference}. The following observations remain:`,
  17, 129, { maxWidth: 176 });

  sectionTitle(pdf, "Reasons recorded", 17, 146);
  let y = 155;
  for (const [index, ground] of grounds.entries()) {
    const height = ground.detail.length > 100 ? 35 : 30;
    roundedCard(pdf, 16, y, 178, height, [250, 250, 249]);
    pdf.setFillColor(...(index === 0 ? RED : BLUE));
    pdf.circle(25, y + 10, 4, "F");
    pdf.setTextColor(255, 255, 255);
    pdf.setFontSize(8);
    pdf.text(String(index + 1), 25, y + 12.5, { align: "center" });
    pdf.setTextColor(...TEXT);
    pdf.setFontSize(10);
    pdf.text(ground.title, 34, y + 10, { maxWidth: 150 });
    pdf.setTextColor(...MUTED);
    pdf.setFontSize(8.2);
    pdf.text(ground.detail, 34, y + 19, { maxWidth: 150 });
    y += height + 7;
  }

  if (round === 1) {
    pdf.setTextColor(...TEXT);
    pdf.setFontSize(8.5);
    pdf.text("Please provide the missing original record and a completed certificate field for reconsideration.", 17, 237, { maxWidth: 175 });
  } else {
    roundedCard(pdf, 16, 238, 178, 28, [250, 247, 240]);
    pdf.setTextColor(...TEXT);
    pdf.setFontSize(8.2);
    pdf.text("Policy citation for the consumables observation: Not stated in this notice.", 22, 249, { maxWidth: 164 });
    pdf.text("No specific policy clause or circular is identified for this ground.", 22, 258, { maxWidth: 164 });
  }

  pdf.setTextColor(...TEXT);
  pdf.setFontSize(8.5);
  pdf.text("Review Officer (synthetic)", 17, 273);
  pdf.setTextColor(...MUTED);
  pdf.setFontSize(7.5);
  pdf.text("This generated notice is a fictional training artifact and has no legal effect.", 17, 278);
  save(pdf, round === 1
    ? "03_rejection_notice_round1.pdf"
    : "04_rejection_notice_round2_recurring.pdf");
}

invoiceAndReceipt();
acknowledgement();
rejectionNotice({
  round: 1,
  date: "12 October 2026",
  title: "REIMBURSEMENT REJECTION NOTICE - ROUND 1",
  reference: "MR-REJ-2026-7714",
  grounds: [
    {
      title: "Original hospital invoice not enclosed",
      detail: "The original, itemized hospital invoice for the claimed treatment was not found in the submitted documents.",
    },
    {
      title: "Essentiality certificate field 4 incomplete",
      detail: "Field 4, describing the medical necessity of the treatment, is blank or incomplete.",
    },
  ],
});
rejectionNotice({
  round: 2,
  date: "03 November 2026",
  title: "REIMBURSEMENT REJECTION NOTICE - ROUND 2",
  reference: "MR-REJ-2026-8840",
  priorReference: "MR-REJ-2026-7714",
  grounds: [
    {
      title: "Original hospital invoice missing",
      detail: "The original hospital invoice remains missing from the claim file, although it was listed in the prior submission acknowledgement.",
    },
    {
      title: "Certain consumables inadmissible",
      detail: "Certain consumables have been treated as inadmissible. The notice does not identify the items or cite a specific policy clause.",
    },
  ],
});
