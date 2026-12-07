export function webDeviceName(userAgent: string): string {
  return `${browserName(userAgent)} on ${systemName(userAgent)}`;
}

function browserName(userAgent: string): string {
  if (userAgent.includes('OPR/')) {
    return 'Opera';
  }
  if (userAgent.includes('Edg/')) {
    return 'Edge';
  }
  if (userAgent.includes('Firefox/')) {
    return 'Firefox';
  }
  if (userAgent.includes('Chrome/')) {
    return 'Chrome';
  }
  if (userAgent.includes('Safari/')) {
    return 'Safari';
  }
  return 'Browser';
}

function systemName(userAgent: string): string {
  if (userAgent.includes('Windows')) {
    return 'Windows';
  }
  if (userAgent.includes('Android')) {
    return 'Android';
  }
  if (userAgent.includes('iPhone') || userAgent.includes('iPad')) {
    return 'iOS';
  }
  if (userAgent.includes('Mac')) {
    return 'macOS';
  }
  if (userAgent.includes('Linux')) {
    return 'Linux';
  }
  return 'unknown system';
}
