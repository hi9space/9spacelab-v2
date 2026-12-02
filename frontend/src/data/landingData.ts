export interface NavItem {
  label: string;
  href: string;
}

export interface FeatureItem {
  id: string;
  badge: string;
  title: string;
  subtitle: string;
  description: string;
  highlights: string[];
  mockupType: "kanban" | "proofing" | "dam";
  reverse?: boolean;
}

export interface ValueCard {
  icon: string;
  title: string;
  subtitle: string;
  description: string;
  tag: string;
}

export interface FooterColumn {
  title: string;
  links: { label: string; href: string }[];
}

export const navItems: NavItem[] = [
  { label: "Tính năng", href: "#features" },
  { label: "Quy trình", href: "#workflow" },
  { label: "Tuyên ngôn", href: "#philosophy" },
  { label: "Dịch vụ", href: "#services" },
  { label: "Bảng giá", href: "/pricing" },
];

export const clientLogos = [
  { name: "Kroma Studio", icon: "Hexagon", domain: "Branding & Visuals" },
  { name: "Forma Agency", icon: "Triangle", domain: "Digital Production" },
  { name: "Mono Design", icon: "Circle", domain: "Spatial & 3D" },
  { name: "Voxel Media", icon: "Square", domain: "Content & Motion" },
  { name: "ArtFlow Labs", icon: "Diamond", domain: "Interactive Web" },
];

export const featuresData: FeatureItem[] = [
  {
    id: "kanban-workflow",
    badge: "Quản trị trực quan",
    title: "Kanban & Luồng công việc phản hồi trực tiếp",
    subtitle: "Loại bỏ nút thắt cổ chai, kết nối nhịp nhàng từ bản thảo thô đến khi xuất bản.",
    description:
      "Tối ưu riêng cho các dự án đa phương tiện: theo dõi tiến độ từng asset đồ họa, video campaign hay ấn phẩm bao bì với các giai đoạn chuẩn hóa. Thao tác kéo thả tức thời, trực quan hóa khối lượng công việc của từng designer.",
    highlights: [
      "Trạng thái trực quan: Phác thảo, Chờ duyệt, Duyệt hoàn tất và Xuất file",
      "Gắn tag theo kênh: Social, Brand Kit, 3D, Packaging, Video",
      "Cảnh báo nghẽn công việc (WIP Limits) giúp đội ngũ duy trì flow state",
    ],
    mockupType: "kanban",
    reverse: false,
  },
  {
    id: "proofing-approval",
    badge: "Phản hồi tại điểm chạm",
    title: "Proofing & Phê duyệt thiết kế không trôi tin nhắn",
    subtitle: "Chấm điểm trực tiếp trên pixel. Duyệt bản thiết kế chỉ sau một lần review.",
    description:
      "Chấm dứt tình trạng comment rải rác trên Zalo, Slack hay email. Khách hàng và Creative Director có thể ghim ghi chú, khoanh vùng chi tiết và phản hồi chuẩn xác ngay trên canvas ảnh, video, hoặc mockup tương tác.",
    highlights: [
      "Pinpoint Annotation: Ghim bình luận chính xác tới từng tọa độ pixel",
      "So sánh phiên bản (Side-by-side / Slider diff) giữa v1, v2 và v3",
      "Ký duyệt chính thức một chạm với con dấu Approved có lưu log lịch sử",
    ],
    mockupType: "proofing",
    reverse: true,
  },
  {
    id: "brand-asset-hub",
    badge: "Kho lưu trữ tập trung",
    title: "Quản lý Tài sản Thương hiệu (Digital Asset Hub)",
    subtitle: "Một nguồn chân lý duy nhất (Single Source of Truth) cho toàn bộ tài sản thiết kế.",
    description:
      "Không còn tình trạng designer dùng nhầm logo cũ hay mã màu sai lệch. 9space tự động trích xuất bảng màu HEX/RGB, phông chữ, vector logo và guideline để cả agency lẫn đối tác luôn sẵn sàng truy cập tức thì.",
    highlights: [
      "Phân nhóm tự động: Brand guidelines, Vector logos, Typography, Color palettes",
      "Xem trước file nhanh không cần tải về (Figma, AI, PSD, SVG, MP4)",
      "Phân quyền xem / chỉnh sửa linh hoạt cho freelancer, client và nội bộ",
    ],
    mockupType: "dam",
    reverse: false,
  },
];

export const valueCards: ValueCard[] = [
  {
    icon: "Feather",
    title: "Tập trung cao độ (Flow State)",
    subtitle: "Không gian làm việc tĩnh lặng cho người sáng tạo",
    description:
      "Loại bỏ 80% cuộc họp cập nhật tình hình vô bổ. Giao diện được thiết kế tối giản thị giác tối đa, giúp designer và copywriter đắm chìm hoàn toàn vào sáng tác.",
    tag: "Tập trung",
  },
  {
    icon: "Layers",
    title: "Không trôi việc (Frictionless Handoff)",
    subtitle: "Chuyển giao mượt mà giữa các mắt xích dự án",
    description:
      "Tự động chuyển tiếp yêu cầu từ Account sang Creative Director, rồi phân bổ tới Art Director và Designer với đầy đủ brief, asset đính kèm và deadline chuẩn.",
    tag: "Liên tục",
  },
  {
    icon: "Zap",
    title: "Tự động hóa thông minh (Smart Workflow)",
    subtitle: "Hệ thống tự vận hành các tác vụ lặp lại",
    description:
      "Tự động gửi email nhắc client duyệt trước deadline, tự động nén và phân phối asset sau khi duyệt, tự sinh checklist nghiệm thu bàn giao dự án.",
    tag: "Tự động",
  },
];

export const footerColumns: FooterColumn[] = [
  {
    title: "Sản phẩm",
    links: [
      { label: "Bảng Kanban sáng tạo", href: "#kanban-workflow" },
      { label: "Hệ thống Proofing", href: "#proofing-approval" },
      { label: "Quản lý Brand Hub", href: "#brand-asset-hub" },
      { label: "Mẫu quy trình Agency", href: "/templates" },
      { label: "Lộ trình phát triển", href: "/roadmap" },
    ],
  },
  {
    title: "Giải pháp",
    links: [
      { label: "Creative Agencies", href: "/solutions/agency" },
      { label: "In-house Marketing", href: "/solutions/in-house" },
      { label: "Design Studios", href: "/solutions/studio" },
      { label: "Freelancer Collective", href: "/solutions/freelancers" },
    ],
  },
  {
    title: "Tài nguyên",
    links: [
      { label: "Tài liệu hướng dẫn", href: "/docs" },
      { label: "Blog Sáng tạo & Quy trình", href: "/blog" },
      { label: "Cộng đồng 9space", href: "/community" },
      { label: "API & Webhooks", href: "/api-docs" },
    ],
  },
  {
    title: "Về 9space",
    links: [
      { label: "Về chúng tôi", href: "/aboutus" },
      { label: "Dịch vụ chuyên môn", href: "/aboutus#services" },
      { label: "Tuyển dụng", href: "/careers" },
      { label: "Chính sách bảo mật", href: "/privacy" },
    ],
  },
];
