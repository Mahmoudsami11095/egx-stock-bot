import { HttpInterceptorFn } from '@angular/common/http';
import {
  isNativeCapacitorPlatform,
  NATIVE_API_BASE_URL,
} from '../services/capacitor-bridge.service';

export const apiBaseUrlInterceptor: HttpInterceptorFn = (req, next) => {
  if (isNativeCapacitorPlatform() && req.url.startsWith('/api/')) {
    return next(
      req.clone({
        url: `${NATIVE_API_BASE_URL}${req.url}`,
      })
    );
  }
  return next(req);
};
