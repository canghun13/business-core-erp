// 핸들러의 접근 선언(11의 6절). 선언 없는 핸들러를 거부하는 가드는 구현 순서 5단계에서 붙인다.
import { SetMetadata } from '@nestjs/common';

export const PUBLIC_ACCESS = 'erp:public';
export const Public = () => SetMetadata(PUBLIC_ACCESS, true);
