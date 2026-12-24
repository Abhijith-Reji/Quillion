import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { catchError, throwError } from 'rxjs';

export const errorInterceptor: HttpInterceptorFn = (req, next) => {
  return next(req).pipe(
    catchError((err: unknown) => {
      if (err instanceof HttpErrorResponse) {
        if (err.status === 0) {
          return throwError(
            () =>
              new HttpErrorResponse({
                error: { error: 'Cannot reach the server.' },
                headers: err.headers,
                status: 0,
                statusText: 'Network Error',
                url: err.url || req.url,
              }),
          );
        }
        if (err.status >= 500 && (!err.error || typeof err.error !== 'object' || !err.error.error)) {
          return throwError(
            () =>
              new HttpErrorResponse({
                error: { error: 'internal server error' },
                headers: err.headers,
                status: err.status,
                statusText: err.statusText,
                url: err.url || req.url,
              }),
          );
        }
      }
      return throwError(() => err);
    }),
  );
};
