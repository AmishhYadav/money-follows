import { describe, expect, it } from 'vitest';
import { parseSms } from '../supabase/functions/_shared/core/sms.ts';

interface ValidSmsCase {
  id: string;
  sms: string;
  amount: number;
  direction: 'debit' | 'credit';
  last4?: string | null;
  merchant?: string | null;
  vpa?: string | null;
  ref?: string | null;
  balance?: number | null;
  institution?: string | null;
}

const VALID_SAMPLES: ValidSmsCase[] = [
  // ── HDFC Bank (10 samples) ────────────────────────────────────────────────
  {
    id: 'hdfc-1: UPI debit',
    sms: 'Sent Rs.240.00 From HDFC Bank A/C *1234 To SWIGGY On 07-11-26 Ref 431211112222 Not You? Call 18002586161',
    amount: 24000,
    direction: 'debit',
    last4: '1234',
    merchant: 'Swiggy',
    ref: '431211112222',
    institution: 'HDFC',
  },
  {
    id: 'hdfc-2: UPI debit with VPA',
    sms: 'Rs. 450.50 debited from a/c **1234 on 07-11-26 to VPA zomato@hdfcbank (UPI Ref No 431222223333). Not you? Call 18002586161.',
    amount: 45050,
    direction: 'debit',
    last4: '1234',
    merchant: 'Zomato',
    vpa: 'zomato@hdfcbank',
    ref: '431222223333',
    institution: 'HDFC',
  },
  {
    id: 'hdfc-3: Credit card spend',
    sms: 'Rs.1,299.00 spent on HDFC Bank Card ending 4821 at AMAZON INDIA on 07-11-2026. Avl Lmt: Rs.1,42,000.00.',
    amount: 129900,
    direction: 'debit',
    last4: '4821',
    merchant: 'Amazon India',
    balance: null,
    institution: 'HDFC',
  },
  {
    id: 'hdfc-4: Credit card x4821 POS',
    sms: 'Alert: You have spent Rs.380.00 on HDFC Bank Credit Card xx4821 at BLUE TOKAI COFFEE on 2026-11-07:14:22:10.',
    amount: 38000,
    direction: 'debit',
    last4: '4821',
    merchant: 'Blue Tokai Coffee',
    institution: 'HDFC',
  },
  {
    id: 'hdfc-5: Salary NEFT credit',
    sms: 'INR 95,000.00 deposited in HDFC Bank A/c XX1234 on 01-11-26 by NEFT from ACME INDIA PVT LTD. Avl Bal: INR 1,45,230.00.',
    amount: 9500000,
    direction: 'credit',
    last4: '1234',
    merchant: 'Acme India Pvt Ltd',
    balance: 14523000,
    institution: 'HDFC',
  },
  {
    id: 'hdfc-6: UPI credit',
    sms: 'Rs.1,500.00 credited to HDFC Bank A/c *1234 on 07-11-26 from VPA priya.sharma@okicici (UPI Ref 431233334444).',
    amount: 150000,
    direction: 'credit',
    last4: '1234',
    vpa: 'priya.sharma@okicici',
    ref: '431233334444',
    institution: 'HDFC',
  },
  {
    id: 'hdfc-7: ATM withdrawal',
    sms: 'Rs.5,000.00 withdrawn from HDFC Bank Card x1234 at KORAMANGALA ATM on 07-11-26. Avl Bal: Rs.28,400.00.',
    amount: 500000,
    direction: 'debit',
    last4: '1234',
    balance: 2840000,
    institution: 'HDFC',
  },
  {
    id: 'hdfc-8: IMPS transfer out',
    sms: 'Rs.12,000.00 debited from HDFC Bank A/c XX1234 on 05-11-26 to LANDLORD RAO via IMPS Ref No 431244445555. Avl Bal Rs.32,100.00.',
    amount: 1200000,
    direction: 'debit',
    last4: '1234',
    merchant: 'Landlord Rao',
    ref: '431244445555',
    balance: 3210000,
    institution: 'HDFC',
  },
  {
    id: 'hdfc-9: Netbanking bill pay',
    sms: 'Rs.2,140.00 debited from HDFC Bank A/C *1234 towards BESCOM ELECTRICITY on 06-11-26. Avl Bal: Rs.29,960.00.',
    amount: 214000,
    direction: 'debit',
    last4: '1234',
    merchant: 'Bescom Electricity',
    balance: 2996000,
    institution: 'HDFC',
  },
  {
    id: 'hdfc-10: Credit card refund',
    sms: 'Refund of Rs.649.00 from SWIGGY credited to your HDFC Bank Credit Card ending 4821 on 07-11-2026.',
    amount: 64900,
    direction: 'credit',
    last4: '4821',
    merchant: 'Swiggy',
    institution: 'HDFC',
  },

  // ── SBI / SBI Card (10 samples) ───────────────────────────────────────────
  {
    id: 'sbi-1: UPI user debit without Rs prefix',
    sms: 'Dear UPI user A/C X5678 debited by 250.0 on date 07Nov26 trf to ZOMATO Refno 431298765432. If not u? call 1800111109. -SBI',
    amount: 25000,
    direction: 'debit',
    last4: '5678',
    merchant: 'Zomato',
    ref: '431298765432',
    institution: 'SBI',
  },
  {
    id: 'sbi-2: UPI debit small chai',
    sms: 'Dear UPI user A/C X5678 debited by 30.00 on date 07Nov26 trf to RAMESH TEA STALL Refno 431287654321 -SBI',
    amount: 3000,
    direction: 'debit',
    last4: '5678',
    merchant: 'Ramesh Tea Stall',
    ref: '431287654321',
    institution: 'SBI',
  },
  {
    id: 'sbi-3: YONO / NEFT credit',
    sms: 'Your A/C XXXXX5678 Credited INR 45,000.00 on 07/11/26 -Deposit by NEFT from TECHSOLUTIONS. Avl Bal INR 67,890.50 -SBI',
    amount: 4500000,
    direction: 'credit',
    last4: '5678',
    balance: 6789050,
    institution: 'SBI',
  },
  {
    id: 'sbi-4: SBI Card spend at merchant',
    sms: 'Rs.1,850.00 spent on your SBI Card ending 3456 at RELIANCE SMART on 07/11/26. Trxn Ref 998877665544. Avl Limit: Rs.88,150.00.',
    amount: 185000,
    direction: 'debit',
    last4: '3456',
    merchant: 'Reliance Smart',
    institution: 'SBI Card',
  },
  {
    id: 'sbi-5: SBI debit card POS',
    sms: 'Thank you for using your SBI Debit Card X5678 for a purchase worth Rs 799.00 on POS at DECATHLON INDIA. Avl Bal Rs 18,200.00.',
    amount: 79900,
    direction: 'debit',
    last4: '5678',
    merchant: 'Decathlon India',
    balance: 1820000,
    institution: 'SBI',
  },
  {
    id: 'sbi-6: SBI ATM cash withdrawal',
    sms: 'Rs 2,000.00 withdrawn from SBI A/c XX5678 on 07-11-26. Updated Bal is Rs 16,200.00.',
    amount: 200000,
    direction: 'debit',
    last4: '5678',
    balance: 1620000,
    institution: 'SBI',
  },
  {
    id: 'sbi-7: SBI UPI credit from friend',
    sms: 'Dear SBI User, your A/c X5678-credited by Rs.800.00 on 07Nov26 by karan@oksbi (Ref No 431276543210).',
    amount: 80000,
    direction: 'credit',
    last4: '5678',
    vpa: 'karan@oksbi',
    ref: '431276543210',
    institution: 'SBI',
  },
  {
    id: 'sbi-8: SBI IMPS debit',
    sms: 'Your A/c XX5678 has been debited with INR 3,500.00 on 07/11/2026 towards IMPS to MEERA NAIR Ref 431265432109. Avl Bal INR 12,700.00 -SBI',
    amount: 350000,
    direction: 'debit',
    last4: '5678',
    ref: '431265432109',
    balance: 1270000,
    institution: 'SBI',
  },
  {
    id: 'sbi-9: SBI Card fuel purchase',
    sms: 'Rs.2,500.00 spent on SBI Card XX3456 at INDIAN OIL PETROL on 06-11-26.',
    amount: 250000,
    direction: 'debit',
    last4: '3456',
    merchant: 'Indian Oil Petrol',
    institution: 'SBI Card',
  },
  {
    id: 'sbi-10: SBI interest credit',
    sms: 'Your SBI A/c XX5678 is credited by Rs.412.00 on 01-11-26 towards Quarterly Interest. Avl Bal: Rs.13,112.00.',
    amount: 41200,
    direction: 'credit',
    last4: '5678',
    merchant: 'Quarterly Interest',
    balance: 1311200,
    institution: 'SBI',
  },

  // ── ICICI Bank (8 samples) ────────────────────────────────────────────────
  {
    id: 'icici-1: Dual-verb UPI debit (; MERCHANT credited)',
    sms: 'ICICI Bank Acct XX9123 debited for Rs 380.00 on 07-Nov-26; SWIGGY credited. UPI:431211223344. Call 18002662 for dispute.',
    amount: 38000,
    direction: 'debit',
    last4: '9123',
    merchant: 'Swiggy',
    ref: '431211223344',
    institution: 'ICICI',
  },
  {
    id: 'icici-2: Dual-verb metro UPI debit',
    sms: 'ICICI Bank Acct XX9123 debited for Rs 60.00 on 07-Nov-26; BENGALURU METRO credited. UPI:431222334455.',
    amount: 6000,
    direction: 'debit',
    last4: '9123',
    merchant: 'Bengaluru Metro',
    ref: '431222334455',
    institution: 'ICICI',
  },
  {
    id: 'icici-3: UPI credit',
    sms: 'Dear Customer, Acct XX9123 is credited with Rs 15,000.00 on 07-Nov-26 from ROHAN SHARMA. UPI:431255667788-ICICI Bank.',
    amount: 1500000,
    direction: 'credit',
    last4: '9123',
    merchant: 'Rohan Sharma',
    ref: '431255667788',
    institution: 'ICICI',
  },
  {
    id: 'icici-4: Credit Card spend',
    sms: 'ICICI Bank Credit Card XX9012 used for INR 2,450.00 on 07-Nov-26 at APPLE INDIA. Avl Lmt: INR 1,20,000.00.',
    amount: 245000,
    direction: 'debit',
    last4: '9012',
    merchant: 'Apple India',
    balance: null,
    institution: 'ICICI',
  },
  {
    id: 'icici-5: Auto-debit utility bill',
    sms: 'ICICI Bank Acct XX9123 debited with INR 999.00 on 07-Nov-26 towards AIRTEL BROADBAND. Avl Bal: INR 42,310.00.',
    amount: 99900,
    direction: 'debit',
    last4: '9123',
    merchant: 'Airtel Broadband',
    balance: 4231000,
    institution: 'ICICI',
  },
  {
    id: 'icici-6: Debit Card swipe',
    sms: 'INR 1,120.00 spent using ICICI Bank Card XX9123 on 07-Nov-26 at APOLLO PHARMACY. Avl Bal: INR 41,190.00.',
    amount: 112000,
    direction: 'debit',
    last4: '9123',
    merchant: 'Apollo Pharmacy',
    balance: 4119000,
    institution: 'ICICI',
  },
  {
    id: 'icici-7: Salary credit NEFT',
    sms: 'ICICI Bank Account XX9123 credited with INR 1,10,000.00 on 01-Nov-26 by NEFT from GLOBEX CORP. Avl Bal is INR 1,51,190.00.',
    amount: 11000000,
    direction: 'credit',
    last4: '9123',
    balance: 15119000,
    institution: 'ICICI',
  },
  {
    id: 'icici-8: Amazon Pay ICICI Card',
    sms: 'INR 549.00 spent on ICICI Bank Card XX9012 on 07-Nov-26 at NETFLIX COM.',
    amount: 54900,
    direction: 'debit',
    last4: '9012',
    merchant: 'Netflix Com',
    institution: 'ICICI',
  },

  // ── Axis Bank (8 samples) ─────────────────────────────────────────────────
  {
    id: 'axis-1: UPI debit',
    sms: 'INR 540.00 debited from A/c no. XX7890 on 07-11-2026 at UBER INDIA via UPI Ref 431299001122. Avl Bal: INR 24,500.00 - Axis Bank',
    amount: 54000,
    direction: 'debit',
    last4: '7890',
    merchant: 'Uber India',
    ref: '431299001122',
    balance: 2450000,
    institution: 'Axis',
  },
  {
    id: 'axis-2: Credit card spend',
    sms: 'Spent INR 890.00 on Axis Bank Card no. XX6543 at BIGBASKET on 07-11-26. Avl Lmt: INR 75,000.00.',
    amount: 89000,
    direction: 'debit',
    last4: '6543',
    merchant: 'Bigbasket',
    institution: 'Axis',
  },
  {
    id: 'axis-3: UPI slash credit',
    sms: 'INR 3,200.00 credited to A/c no. XX7890 on 07-11-2026 by UPI/431299887766/PRIYA VERMA. Avl Bal: INR 27,700.00 - Axis Bank',
    amount: 320000,
    direction: 'credit',
    last4: '7890',
    merchant: 'Priya Verma',
    ref: '431299887766',
    balance: 2770000,
    institution: 'Axis',
  },
  {
    id: 'axis-4: UPI slash debit',
    sms: 'INR 145.00 debited from A/c no. XX7890 on 07-11-2026 Info: UPI/P2M/431288776655/BLINKIT. Avl Bal: INR 27,555.00 - Axis Bank',
    amount: 14500,
    direction: 'debit',
    last4: '7890',
    merchant: 'Blinkit',
    ref: '431288776655',
    balance: 2755500,
    institution: 'Axis',
  },
  {
    id: 'axis-5: Axis ATM withdrawal',
    sms: 'INR 4,000.00 withdrawn from Axis Bank A/c no. XX7890 on 07-11-26 at INDIRANAGAR ATM. Avl Bal: INR 23,555.00.',
    amount: 400000,
    direction: 'debit',
    last4: '7890',
    balance: 2355500,
    institution: 'Axis',
  },
  {
    id: 'axis-6: Axis Flipkart card spend',
    sms: 'Thank you for using Axis Bank Card XX6543 for Rs.3,499.00 at FLIPKART on 07-11-2026.',
    amount: 349900,
    direction: 'debit',
    last4: '6543',
    merchant: 'Flipkart',
    institution: 'Axis',
  },
  {
    id: 'axis-7: Axis IMPS credit',
    sms: 'INR 6,000.00 credited to Axis Bank A/c XX7890 on 06-11-26 from ARJUN MEHTA via IMPS Ref 431277665544.',
    amount: 600000,
    direction: 'credit',
    last4: '7890',
    merchant: 'Arjun Mehta',
    ref: '431277665544',
    institution: 'Axis',
  },
  {
    id: 'axis-8: Axis mutual fund SIP debit',
    sms: 'INR 10,000.00 debited from Axis Bank A/c XX7890 towards ZERODHA COIN SIP on 05-11-26. Avl Bal: INR 13,555.00.',
    amount: 1000000,
    direction: 'debit',
    last4: '7890',
    merchant: 'Zerodha Coin Sip',
    balance: 1355500,
    institution: 'Axis',
  },

  // ── Kotak Mahindra Bank (8 samples) ───────────────────────────────────────
  {
    id: 'kotak-1: Sent Rs via UPI VPA',
    sms: 'Sent Rs.180.00 from Kotak Bank AC X4321 to zepto@icici on 07-11-26.UPI Ref 431244556677. Avl bal:Rs.9,820.00',
    amount: 18000,
    direction: 'debit',
    last4: '4321',
    merchant: 'Zepto',
    vpa: 'zepto@icici',
    ref: '431244556677',
    balance: 982000,
    institution: 'Kotak',
  },
  {
    id: 'kotak-2: Received Rs via UPI VPA',
    sms: 'Received Rs.1,500.00 in your Kotak Bank AC X4321 from rahul@okaxis on 07-11-26.UPI Ref 431277889900. Avl bal:Rs.11,320.00',
    amount: 150000,
    direction: 'credit',
    last4: '4321',
    vpa: 'rahul@okaxis',
    ref: '431277889900',
    balance: 1132000,
    institution: 'Kotak',
  },
  {
    id: 'kotak-3: Kotak Credit Card spend',
    sms: 'Rs.650.00 spent on Kotak Credit Card XX2109 on 07-Nov-2026 at NETFLIX. Avl Limit Rs.64,350.00.',
    amount: 65000,
    direction: 'debit',
    last4: '2109',
    merchant: 'Netflix',
    institution: 'Kotak',
  },
  {
    id: 'kotak-4: Kotak Debit Card POS',
    sms: 'Rs.420.00 spent on Kotak Bank Debit Card XX4321 at STARBUCKS COFFEE on 07-11-26. Combined Avl Bal: Rs.10,900.00.',
    amount: 42000,
    direction: 'debit',
    last4: '4321',
    merchant: 'Starbucks Coffee',
    balance: 1090000,
    institution: 'Kotak',
  },
  {
    id: 'kotak-5: Kotak NEFT credit',
    sms: 'Rs.25,000.00 credited to your Kotak Bank AC X4321 on 07-11-26 by NEFT from STUDIO DESIGN LLP. Avl Bal: Rs.35,900.00.',
    amount: 2500000,
    direction: 'credit',
    last4: '4321',
    merchant: 'Studio Design Llp',
    balance: 3590000,
    institution: 'Kotak',
  },
  {
    id: 'kotak-6: Kotak UPI merchant payment',
    sms: 'Sent Rs.85.00 from Kotak Bank AC X4321 to Rapido Bike on 07-11-26. UPI Ref 431212121212.',
    amount: 8500,
    direction: 'debit',
    last4: '4321',
    merchant: 'Rapido Bike',
    ref: '431212121212',
    institution: 'Kotak',
  },
  {
    id: 'kotak-7: Kotak IMPS transfer',
    sms: 'Rs.4,500.00 debited from Kotak Bank AC X4321 on 06-11-26 to ANANYA RAO via IMPS Ref 431234343434.',
    amount: 450000,
    direction: 'debit',
    last4: '4321',
    merchant: 'Ananya Rao',
    ref: '431234343434',
    institution: 'Kotak',
  },
  {
    id: 'kotak-8: Kotak refund credit',
    sms: 'Rs.320.00 credited to Kotak Bank AC X4321 on 05-11-26 towards refund from BOOKMYSHOW.',
    amount: 32000,
    direction: 'credit',
    last4: '4321',
    merchant: 'Bookmyshow',
    institution: 'Kotak',
  },

  // ── Other Banks, Cards & Wallets (10 samples) ─────────────────────────────
  {
    id: 'other-1: IDFC First Bank UPI debit',
    sms: 'Your IDFC FIRST Bank A/c XX8811 is debited by Rs. 275.00 on 07-11-26 towards THIRD WAVE COFFEE. UPI Ref: 431256565656. Avl Bal: Rs. 19,400.00.',
    amount: 27500,
    direction: 'debit',
    last4: '8811',
    merchant: 'Third Wave Coffee',
    ref: '431256565656',
    balance: 1940000,
    institution: 'IDFC First',
  },
  {
    id: 'other-2: OneCard spend',
    sms: 'You spent ₹ 1,499.00 on your OneCard ending 7722 at MYNTRA on 07 Nov 2026.',
    amount: 149900,
    direction: 'debit',
    last4: '7722',
    merchant: 'Myntra',
    institution: 'OneCard',
  },
  {
    id: 'other-3: Amex card spend',
    sms: 'Alert: INR 4,200.00 spent on your American Express Card ending 1004 at TAJ HOTELS on 07/11/2026.',
    amount: 420000,
    direction: 'debit',
    last4: '1004',
    merchant: 'Taj Hotels',
    institution: 'Amex',
  },
  {
    id: 'other-4: IndusInd Bank UPI debit',
    sms: 'INR 190.00 debited from IndusInd Bank A/C XX3344 towards dunzo@axisbank. UPI Ref 431278787878. Avl Bal: INR 8,400.00.',
    amount: 19000,
    direction: 'debit',
    last4: '3344',
    merchant: 'Dunzo',
    vpa: 'dunzo@axisbank',
    ref: '431278787878',
    balance: 840000,
    institution: 'IndusInd',
  },
  {
    id: 'other-5: Federal Bank UPI credit',
    sms: 'Rs. 2,000.00 credited to your Federal Bank A/c XX6677 on 07-11-2026 from dev@okhdfcbank. UPI Ref: 431290909090.',
    amount: 200000,
    direction: 'credit',
    last4: '6677',
    vpa: 'dev@okhdfcbank',
    ref: '431290909090',
    institution: 'Federal Bank',
  },
  {
    id: 'other-6: Yes Bank credit card',
    sms: 'INR 740.00 spent on YES BANK Credit Card ending 5511 at CULT FIT on 07-11-2026.',
    amount: 74000,
    direction: 'debit',
    last4: '5511',
    merchant: 'Cult Fit',
    institution: 'Yes Bank',
  },
  {
    id: 'other-7: Paytm Wallet debit',
    sms: 'Rs. 120.00 paid from your Paytm Wallet at Namma Yatri Auto on 07-11-2026. Updated Balance: Rs. 880.00.',
    amount: 12000,
    direction: 'debit',
    merchant: 'Namma Yatri Auto',
    balance: 88000,
    institution: 'Paytm',
  },
  {
    id: 'other-8: Canara Bank UPI debit',
    sms: 'An amount of INR 310.00 has been debited from Canara Bank A/c XX2211 on 07-11-26 towards UPI/431213572468/PHARMEASY. Avl Bal INR 14,200.00.',
    amount: 31000,
    direction: 'debit',
    last4: '2211',
    merchant: 'Pharmeasy',
    ref: '431213572468',
    balance: 1420000,
    institution: 'Canara Bank',
  },
  {
    id: 'other-9: Bank of Baroda debit',
    sms: 'Rs.500.00 debited from Bank of Baroda A/c XX4499 on 07-11-26 to JIO PREPAID via UPI Ref 431224681357.',
    amount: 50000,
    direction: 'debit',
    last4: '4499',
    merchant: 'Jio Prepaid',
    ref: '431224681357',
    institution: 'Bank of Baroda',
  },
  {
    id: 'other-10: PNB UPI debit',
    sms: 'PNB Acct XX7788 debited for Rs. 160.00 on 07-11-26 to NANDINI MILK PARLOUR via UPI Ref 431236925814.',
    amount: 16000,
    direction: 'debit',
    last4: '7788',
    merchant: 'Nandini Milk Parlour',
    ref: '431236925814',
    institution: 'PNB',
  },
];

const REJECTED_SAMPLES: Array<{ id: string; sms: string }> = [
  {
    id: 'reject-1: HDFC OTP',
    sms: '482910 is your OTP for transaction of Rs. 2,400.00 on HDFC Bank Card ending 4821 at SWIGGY. Do not share this OTP.',
  },
  {
    id: 'reject-2: SBI OTP',
    sms: 'Dear Customer, 918273 is the ONE TIME PASSWORD for your transaction of INR 1,500.00 at AMAZON.',
  },
  {
    id: 'reject-3: Verification code',
    sms: 'Your verification code for Axis Bank NetBanking login and Rs 5,000 transfer is 334455.',
  },
  {
    id: 'reject-4: Pre-approved loan promo',
    sms: 'Congratulations! You have a pre-approved personal loan of Rs. 5,00,000 on your HDFC Bank A/c XX1234. Click here to avail now! T&C apply.',
  },
  {
    id: 'reject-5: Cashback promo offer',
    sms: 'Get flat Rs. 250 cashback on Swiggy using your ICICI Bank Credit Card! Offer valid till 30 Nov. T&C apply.',
  },
  {
    id: 'reject-6: Win prize promo',
    sms: 'Spend Rs. 10,000 on your Kotak Card this week and win up to Rs. 2,000 voucher! Apply now.',
  },
  {
    id: 'reject-7: Credit card statement generated',
    sms: 'Statement for your HDFC Bank Credit Card ending 4821 is generated. Total Amount Due: Rs. 28,450.00. Minimum Amount Due: Rs. 1,420.00. Due date is 25-11-2026.',
  },
  {
    id: 'reject-8: Bill due reminder',
    sms: 'Reminder: Your SBI Card XX3456 bill of Rs. 14,200.00 is due on 12-Nov-2026. Please pay by due date to avoid late fee.',
  },
  {
    id: 'reject-9: Upcoming auto-debit reminder',
    sms: 'Your e-mandate of Rs. 999.00 towards NETFLIX on Axis Bank Card XX6543 will be debited on 10-11-2026. Please maintain sufficient balance.',
  },
  {
    id: 'reject-10: Mandate registration notice',
    sms: 'Standing instruction / mandate for Rs. 15,000.00 towards ZERODHA SIP has been registered on your ICICI Bank Acct XX9123.',
  },
  {
    id: 'reject-11: Declined transaction',
    sms: 'Your transaction of Rs. 1,200.00 on HDFC Bank Card ending 4821 at ZOMATO was declined due to incorrect PIN.',
  },
  {
    id: 'reject-12: Failed UPI transaction',
    sms: 'Transaction failed: Rs. 450.00 from SBI A/c X5678 to swiggy@axisbank could not be processed due to insufficient balance.',
  },
  {
    id: 'reject-13: Reward points alert',
    sms: 'You have earned 250 reward points credited to your Axis Bank Card. Redeem your 2500 points now!',
  },
  {
    id: 'reject-14: Ambiguous direction with amount only',
    sms: 'HDFC Bank update regarding A/c XX1234 for amount Rs. 500.00 on 07-11-2026.',
  },
  {
    id: 'reject-15: Empty or non-banking chat text',
    sms: 'Hey, are we still meeting at 7pm for dinner?',
  },
  {
    id: 'reject-16: Upgrade card limit offer',
    sms: 'You are eligible for a credit limit increase up to Rs. 3,00,000 on your ICICI Bank Card XX9012. Upgrade your card today.',
  },
];

describe('core/sms — Indian bank, card, and UPI SMS parser (60+ synthetic samples)', () => {
  it('has at least 60 total synthetic SMS samples', () => {
    expect(VALID_SAMPLES.length + REJECTED_SAMPLES.length).toBeGreaterThanOrEqual(60);
  });

  for (const sample of VALID_SAMPLES) {
    it(`parses ${sample.id}`, () => {
      const res = parseSms(sample.sms);
      expect(res).not.toBeNull();
      if (!res) return;
      expect(res.amount).toBe(sample.amount);
      expect(res.direction).toBe(sample.direction);
      if (sample.last4 !== undefined) {
        expect(res.last4).toBe(sample.last4);
      }
      if (sample.merchant !== undefined) {
        expect(res.merchant).toBe(sample.merchant);
      }
      if (sample.vpa !== undefined) {
        expect(res.vpa).toBe(sample.vpa);
      }
      if (sample.ref !== undefined) {
        expect(res.ref).toBe(sample.ref);
      }
      if (sample.balance !== undefined) {
        expect(res.balance).toBe(sample.balance);
      }
      if (sample.institution !== undefined) {
        expect(res.accountHint.institution).toBe(sample.institution);
      }
    });
  }

  for (const rejected of REJECTED_SAMPLES) {
    it(`rejects ${rejected.id}`, () => {
      expect(parseSms(rejected.sms)).toBeNull();
    });
  }
});

describe('core/sms — review regressions', () => {
  it('a transfer out with a "credited to beneficiary" tail is a debit, not a credit', () => {
    const r = parseSms('Rs 500.00 transferred from A/c XX1234 to ROHAN SHARMA. Credited to beneficiary A/c');
    expect(r?.direction).toBe('debit');
    expect(r?.amount).toBe(50000);
  });

  it('a UPI "sent to … credited to beneficiary" alert is a debit', () => {
    const r = parseSms('UPI: Rs 500 sent to rohan@okaxis from A/c XX1234, credited to beneficiary');
    expect(r?.direction).toBe('debit');
    expect(r?.vpa).toBe('rohan@okaxis');
  });

  it('a credit word with no tie to the owner account yields null instead of a guess', () => {
    expect(parseSms('Rs 500 credited to the merchant')).toBeNull();
    expect(parseSms('Rs 500 credited. Ref 431211112222 UPI')).toBeNull();
  });

  it('a genuine credit bound to the owner account is still a credit', () => {
    expect(parseSms('Rs.320.00 credited to Kotak Bank AC X4321 on 05-11-26 towards refund from BOOKMYSHOW.')?.direction).toBe('credit');
  });

  it('a leading date after the verb is not the amount (prefers the currency-prefixed one)', () => {
    expect(parseSms('A/c XX1234 debited 07-11-26 Rs 500.00')?.amount).toBe(50000);
    expect(parseSms('A/c XX1234 debited 07/11/26 Rs 500.00')?.amount).toBe(50000);
    expect(parseSms('A/c XX1234 debited 07 Nov Rs 500.00 to SWIGGY')?.amount).toBe(50000);
  });

  it('a bare SBI-style "debited by 250.0" amount still parses', () => {
    expect(parseSms('SBI: A/c X5678 debited by 250.0 on 07Nov26 trf to NANDINI Refno 431276543210')?.amount).toBe(25000);
  });

  it('a real debit alert with a "Do not share OTP" footer is not rejected as an OTP', () => {
    const r = parseSms('Rs.500 debited from A/c XX1234 at SWIGGY on 07-11-26. Do not share OTP, CVV or PIN with anyone.');
    expect(r?.direction).toBe('debit');
    expect(r?.amount).toBe(50000);
  });

  it('messages that ARE an OTP stay rejected, even when they quote an amount', () => {
    expect(parseSms('Your OTP is 123456 for Rs 500 payment to Swiggy. Do not share OTP.')).toBeNull();
    expect(parseSms('123456 is your OTP for Rs 500 paid to SWIGGY via HDFC Bank A/c XX1234.')).toBeNull();
    expect(parseSms('Use OTP 4321 to approve Rs 900 spent on Axis Card XX1111.')).toBeNull();
  });
});

describe('incoming transfers are credits (lead review)', () => {
  const credits: Array<[string, number]> = [
    ['Rs 500 transferred to your A/c XX1234 from ROHAN SHARMA. Ref 123456789012', 50000],
    ['INR 2,000.00 transferred to your account XX4321 by NEFT from ACME PVT LTD', 200000],
    ['Rs.1500 sent to your a/c XX9876 by Rahul via UPI. UPI Ref 412345678901', 150000],
  ];
  for (const [text, amount] of credits) {
    it(text.slice(0, 48), () => {
      expect(parseSms(text)).toMatchObject({ direction: 'credit', amount });
    });
  }
  it('money sent to someone else is still a debit', () => {
    expect(parseSms('Sent Rs.120.00 From HDFC Bank A/C *1234 To ZOMATO On 07/11/26 Ref 431234567891')).toMatchObject({ direction: 'debit', amount: 12000 });
    expect(parseSms('Rs 500.00 transferred from A/c XX1234 to ROHAN SHARMA. Credited to beneficiary A/c')).toMatchObject({ direction: 'debit', amount: 50000 });
  });
});
