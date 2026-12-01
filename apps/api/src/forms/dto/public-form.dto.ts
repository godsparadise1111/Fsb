import { IsISO8601, IsInt, IsObject, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class CreatePublicLinkDto {
  @IsOptional() @IsString() @MaxLength(160) title?: string;
  @IsOptional() @IsISO8601() opensAt?: string;
  @IsOptional() @IsISO8601() closesAt?: string;
  @IsOptional() @IsInt() @Min(1) @Max(100000) maxSubmissions?: number;
}

export class PublicSubmitDto {
  @IsObject() data: Record<string, unknown>;
  /** Honeypot: a hidden input real visitors never fill. Bots that do are answered with success and ignored. */
  @IsOptional() @IsString() @MaxLength(200) website?: string;
}
