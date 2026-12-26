'use client';
import { useState, useEffect, useRef } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Mail, MapPin, Phone } from 'lucide-react';
import { toast } from 'sonner';
import { getProductBySlugOrId } from '@/data/products';
import { getActiveMarketPickups } from '@/data/markets';
import { marketContactMessage, sizeInquiryText } from '@/lib/request-handoff.mjs';
import {
  CONTACT_PHONE_DISPLAY,
  CONTACT_PHONE_HREF,
  HAS_PUBLIC_PHONE,
  MARKET_LOCATION_LABEL,
  SUPPORT_EMAIL,
  SUPPORT_HOURS_LABEL,
} from '@/lib/site-config';

export default function ContactPage() {
  const [uncertain, setUncertain] = useState(false);
  const inFlight = useRef(false);
  const attempt = useRef(null);
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    subject: '',
    message: '',
  });
  const [isWebsiteMessage, setIsWebsiteMessage] = useState(false);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('source') === 'message-us') {
      setIsWebsiteMessage(true);
      setFormData((current) => ({ ...current,
        subject: current.subject || 'Question for Taste of Gratitude',
      }));
      if (window.location.hash === '#send-message') {
        const frame = window.requestAnimationFrame(() => {
          document.getElementById('send-message')?.scrollIntoView({ block: 'start' });
        });
        return () => window.cancelAnimationFrame(frame);
      }
    }
    if (params.get('request') === 'non-market-pickup') {
      setFormData((current) => ({
        ...current,
        subject: 'Question about Monday Browns Mill pickup',
        message: 'Hi! Could you tell me if Monday pickup between 12 and 5 PM near Browns Mill is available? Thanks!',
      }));
    }
    const knownName = {'apg':'Always Pursue Gratitude','always-pursue-gratitude':'Always Pursue Gratitude',
      'herbal-vibe':'Herbal Vibe','soursop-chai-gel':'Soursop Chai Gel','pineapple-mango-lemonade':'Pineapple Mango Lemonade'};
    const key = params.get('product') || '';
    const name = getProductBySlugOrId(key)?.name || (Object.prototype.hasOwnProperty.call(knownName,key) ? knownName[key] : '');
    if (params.get('request') === 'product-size') {
      setIsWebsiteMessage(true);
      setFormData(current => ({...current, subject:'Question about product sizes',
        message: sizeInquiryText(params, name)}));
    }
    if (params.get('request') === 'market-preorder') {
      const market = getActiveMarketPickups().find((item) => item.id === params.get('market'));
      setIsWebsiteMessage(true);
      setFormData((current) => ({
        ...current,
        subject: current.subject || 'Question about market availability',
        message: current.message || ((params.has('size') || params.has('seenCents')) ? sizeInquiryText(params, name, market?.name) : marketContactMessage(name, market?.name)),
      }));
    }
  }, []);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [reference, setReference] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (inFlight.current || uncertain) return;
    inFlight.current = true;
    setIsSubmitting(true);
    setError('');
    
    try {
      const response = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...formData, requestId: attempt.current || (attempt.current = crypto.randomUUID()) }),
      });

      const data = await response.json();

      if (response.status >= 400 && response.status < 500) {
        setError(data.error || 'Check your details and try again.');
        return;
      }
      if (!response.ok || !data.success || !data.id) {
        throw new Error(data.error || 'We couldn’t send your message. Please try again.');
      }
      
      setReference(data.id.slice(-12));
      attempt.current = null;
      toast.success('Message saved. Thanks for reaching out.');
      setFormData({ name: '', email: '', subject: '', message: '' });
    } catch {
      setUncertain(true);
      setError('We couldn’t confirm receipt. Please check with us by email before resending this message.');

    } finally {
      inFlight.current = false;
      setIsSubmitting(false);
    }
  };

  const handleChange = (e) => {
    setReference('');
    attempt.current = null;
    setFormData({
      ...formData,
      [e.target.name]: e.target.value,
    });
  };

  return (
    <main className="container py-16">
      <div className="max-w-4xl mx-auto">
        <div className="text-center mb-12">
          <h1 className="text-4xl md:text-5xl font-bold mb-4">We’d love to hear from you</h1>
          <p className="text-muted-foreground text-lg">
            Questions about a flavor, an order, or visiting Serenbe? Send a note and we’ll get back to you.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-8 mb-12">
          <Card className="text-center">
            <CardContent className="pt-6">
              <div className="icon-container mx-auto mb-4">
                <Mail className="h-6 w-6 text-emerald-700" />
              </div>
              <h3 className="font-semibold mb-2">Email</h3>
              <a
                href={`mailto:${SUPPORT_EMAIL}`}
                className="text-sm text-muted-foreground hover:text-emerald-700 transition-colors"
              >
                {SUPPORT_EMAIL}
              </a>
            </CardContent>
          </Card>

          <Card className="text-center">
            <CardContent className="pt-6">
              <div className="icon-container mx-auto mb-4">
                <Phone className="h-6 w-6 text-emerald-700" />
              </div>
              <h3 className="font-semibold mb-2">Phone</h3>
              {HAS_PUBLIC_PHONE ? (
                <a
                  href={CONTACT_PHONE_HREF}
                  className="text-sm text-muted-foreground hover:text-emerald-700 transition-colors"
                >
                  {CONTACT_PHONE_DISPLAY}
                </a>
              ) : (
                <a
                  href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('Phone Support Request')}`}
                  className="text-sm text-muted-foreground hover:text-emerald-700 transition-colors"
                >
                  Email us to request a call
                </a>
              )}
              <p className="text-xs text-muted-foreground mt-1">{SUPPORT_HOURS_LABEL}</p>
            </CardContent>
          </Card>

          <Card className="text-center">
            <CardContent className="pt-6">
              <div className="icon-container mx-auto mb-4">
                <MapPin className="h-6 w-6 text-emerald-700" />
              </div>
              <h3 className="font-semibold mb-2">Location</h3>
              <p className="text-sm text-muted-foreground">
                {MARKET_LOCATION_LABEL}
              </p>
            </CardContent>
          </Card>
        </div>

        <Card id="send-message" className="scroll-mt-24">
          <CardHeader>
            <CardTitle>Send a message</CardTitle>
            {isWebsiteMessage && (
              <p className="text-sm leading-6 text-stone-700">
                We’ll reply using the email address you share.
                Sending a message doesn’t place an order or charge you.
              </p>
            )}
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-6">
              <div role="status" aria-live="polite">
                {reference && <p className="rounded-lg bg-emerald-50 p-4 text-emerald-950">Message received. Your reference is <strong>{reference}</strong>. No items have been reserved or charged.</p>}
              </div>
              {error && (
                <div className="p-3 text-sm text-red-600 bg-red-50 border border-red-200 rounded-md">
                  {error}{' '}<a className="underline" href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(formData.subject)}&body=${encodeURIComponent(formData.message)}`}>Open your email app with this message</a>
                </div>
              )}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="name">Name *</Label>
                  <Input
                    id="name"
                    name="name"
                    value={formData.name}
                    onChange={handleChange}
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="email">Email *</Label>
                  <Input
                    id="email"
                    name="email"
                    type="email"
                    value={formData.email}
                    onChange={handleChange}
                    required
                    placeholder="your@email.com"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="subject">Subject *</Label>
                <Input
                  id="subject"
                  name="subject"
                  value={formData.subject}
                  onChange={handleChange}
                  required
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="message">Message *</Label>
                <Textarea
                  id="message"
                  name="message"
                  value={formData.message}
                  onChange={handleChange}
                  required
                  rows={6}
                />
              </div>

              <Button
                type="submit"
                disabled={isSubmitting || uncertain}
                className="w-full bg-emerald-800 hover:bg-emerald-900 text-white"
                size="lg"
              >
                {uncertain ? 'Receipt unconfirmed' : isSubmitting ? 'Sending…' : 'Send message'}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
