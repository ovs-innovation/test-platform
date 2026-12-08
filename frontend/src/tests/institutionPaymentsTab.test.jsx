import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ToastProvider } from '../context/ToastContext.jsx';
import PaymentsTab from '../components/institution/tabs/PaymentsTab.jsx';

describe('Institution PaymentsTab Dynamic Subscription & Invoices UI', () => {
  const sampleBilling = {
    invoices: [
      {
        id: 3,
        invoice_number: 'INV-EDV-2026-0091',
        package_name: 'AIETS Institutional package, 12 months',
        gst_amount: '18305.00',
        total_amount: '120000.00',
        payment_status: 'Paid',
        payment_date: '2026-04-02T10:00:00Z',
        pdf_url: '/invoices/INV-EDV-2026-0091.pdf',
      },
    ],
    subscription: {
      institution_name: 'SS Classes',
      package_name: 'AIETS Institutional',
      valid_until: '2027-03-31T00:00:00Z',
      days_to_renewal: 116,
      total_licenses: 140,
      used_licenses: 110,
      available_licenses: 30,
      payment_status: 'Paid',
      invoices_count: 1,
    },
    batch_seat_usage: [
      { batch_id: 1, batch_name: 'NEET 2027 Morning', max_capacity: 40, enrolled_count: 35 },
      { batch_id: 2, batch_name: 'NEET Repeater', max_capacity: 35, enrolled_count: 28 },
    ],
    pending_requests: [],
  };

  it('renders dynamic Subscription, Licence seats, Renewal, Seat use by batch bars, and Invoices in dark and light mode', () => {
    const darkHtml = renderToStaticMarkup(
      <ToastProvider>
        <PaymentsTab
          institution={{ id: 44, name: 'SS Classes' }}
          instId={44}
          initialBillingData={sampleBilling}
          isDarkMode={true}
        />
      </ToastProvider>
    );

    expect(darkHtml).toContain('Subscription and licences');
    expect(darkHtml).toContain('Request more licences');
    expect(darkHtml).toContain('AIETS Institutional');
    expect(darkHtml).toContain('110 / 140');
    expect(darkHtml).toContain('30 free');
    expect(darkHtml).toContain('116 days');
    expect(darkHtml).toContain('Seat use by batch');
    expect(darkHtml).toContain('NEET 2027 Morning');
    expect(darkHtml).toContain('35/40');
    expect(darkHtml).toContain('INV-EDV-2026-0091');
    expect(darkHtml).toContain('₹1,20,000');
    expect(darkHtml).toContain('Paid');

    const lightHtml = renderToStaticMarkup(
      <ToastProvider>
        <PaymentsTab
          institution={{ id: 44, name: 'SS Classes' }}
          instId={44}
          initialBillingData={{ ...sampleBilling, invoices: [] }}
          isDarkMode={false}
        />
      </ToastProvider>
    );
    expect(lightHtml).toContain('bg-white border-[#dfe4f1] text-[#121933]');
    expect(lightHtml).toContain('No GST invoices issued yet.');
  });
});
