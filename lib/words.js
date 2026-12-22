// Indian-system number-to-words for invoice/receipt "amount in words".

var ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
  'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
var TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function twoDigits(n) {
  if (n < 20) return ONES[n];
  return TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : '');
}

function rupeesWords(n) {
  if (n === 0) return 'Zero';
  var parts = [];
  var crore = Math.floor(n / 10000000);
  var lakh = Math.floor(n / 100000) % 100;
  var thousand = Math.floor(n / 1000) % 100;
  var rest = n % 1000;
  if (crore) parts.push(twoDigits(crore) + ' Crore');
  if (lakh) parts.push(twoDigits(lakh) + ' Lakh');
  if (thousand) parts.push(twoDigits(thousand) + ' Thousand');
  if (rest >= 100) parts.push(ONES[Math.floor(rest / 100)] + ' Hundred');
  if (rest % 100) parts.push(twoDigits(rest % 100));
  return parts.join(' ');
}

exports.inWords = function (amount) {
  var total = Math.round(Number(amount || 0) * 100) / 100;
  var rupees = Math.floor(total);
  var paise = Math.round((total - rupees) * 100);
  var text = rupeesWords(rupees) + ' Rupees';
  if (paise > 0) text += ' and ' + twoDigits(paise) + ' Paise';
  return text + ' Only';
};
